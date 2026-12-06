/**
 * 圣诞树场景（零依赖，Canvas 2D）
 *
 * 两套状态：
 *   dark —— 深冬夜里一棵近乎剪影的冷杉，只有挂饰自带微光（点亮前）
 *   lit  —— 银白针叶、金蓝灯带、树顶星芒、地面暖光（平安夜点亮后）
 *
 * 关键能力：
 *   - 确定性槽位：服务端只发 slot 0..998，这里把挂位按全树均匀分配，
 *     祝福不论多少条都均匀分布在整棵树上
 *   - addOrnament：从屏幕坐标飞入并挂好
 *   - playReveal：自下而上「点亮」整棵树的揭幕动画
 *   - 点亮后点击树上挂饰回调 onOrnamentClick
 *
 * 渲染策略：背景、暗树、亮树各画一次到离屏画布，每帧只做合成 + 动态挂饰 / 灯 / 雪，
 * 移动端也能稳定 60fps 附近。
 */

const TAU = Math.PI * 2;

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const sm = (v) => {
  v = clamp(v);
  return v * v * (3 - 2 * v);
};
const lerp = (a, b, t) => a + (b - a) * t;
const rgba = (r, g, b, a) =>
  `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${Math.max(0, Math.min(1, a)).toFixed(3)})`;

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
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

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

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

const NEEDLES_LIT = ['#edf7ff', '#b9d6f2', '#e0e5fb', '#a7b9db', '#fff8ed', '#c9e0eb', '#a0c1dc'];
const NEEDLES_DARK = ['#0f1e30', '#142538', '#112031', '#1a2d44', '#1f3650', '#0d1a2b', '#2a4767'];

/* ------------------------------------------------------------------ *
 * 每棵树不一样的「主题 + 形态」
 * 由 treeId 哈希决定，同一棵树每次打开都一致，不同树颜色/形态不同。
 * ------------------------------------------------------------------ */

const THEMES = [
  {
    id: 'ice',
    sky: ['#02050d', '#050c19', '#0a1526', '#060d19'],
    wash: [70, 112, 164],
    ground: [198, 220, 246],
    needlesLit: NEEDLES_LIT,
    needlesDark: NEEDLES_DARK,
    ribbonA: [
      [7, 'rgba(128,187,255,.035)'],
      [4, 'rgba(149,201,255,.075)'],
      [2, 'rgba(179,225,255,.28)'],
      [0.8, 'rgba(239,255,255,.48)'],
    ],
    ribbonB: [
      [2.6, 'rgba(240,195,132,.09)'],
      [0.9, 'rgba(249,216,163,.36)'],
      [0.35, 'rgba(255,241,197,.6)'],
    ],
    fairyWarm: '#ffe6ae',
    fairyCool: '#e2f4ff',
    starCore: ['#ffe8a8', '#fff8da'],
    starGlow: [255, 247, 218],
    ray: [255, 240, 190],
    beam: [221, 239, 255],
    snowCool: '#dcebff',
    snowWarm: '#ffe9c6',
    ambientWarm: [255, 222, 168],
    ambientCool: [150, 195, 255],
  },
  {
    id: 'ember',
    sky: ['#070409', '#12090d', '#1e1117', '#0b0609'],
    wash: [150, 90, 70],
    ground: [246, 214, 196],
    needlesLit: ['#fff4e2', '#ffd9a8', '#f0bd85', '#ffe9cc', '#fff9ef', '#e3ab72', '#ffd7a0'],
    needlesDark: ['#1a1010', '#241416', '#1c1012', '#2a1818', '#301b1a', '#170d0e', '#3a2420'],
    ribbonA: [
      [7, 'rgba(255,170,90,.04)'],
      [4, 'rgba(255,190,120,.08)'],
      [2, 'rgba(255,214,160,.3)'],
      [0.8, 'rgba(255,243,220,.5)'],
    ],
    ribbonB: [
      [2.6, 'rgba(255,100,90,.09)'],
      [0.9, 'rgba(255,150,120,.36)'],
      [0.35, 'rgba(255,205,180,.6)'],
    ],
    fairyWarm: '#ffe2ac',
    fairyCool: '#ffd0c0',
    starCore: ['#ffe8b0', '#fff6d8'],
    starGlow: [255, 224, 176],
    ray: [255, 220, 170],
    beam: [255, 214, 190],
    snowCool: '#ffe9de',
    snowWarm: '#ffe2b8',
    ambientWarm: [255, 200, 150],
    ambientCool: [255, 160, 120],
  },
  {
    id: 'rose',
    sky: ['#07040a', '#110913', '#1d1024', '#0a060d'],
    wash: [150, 90, 130],
    ground: [244, 210, 226],
    needlesLit: ['#fff2f7', '#ffc9db', '#e8a3bd', '#ffd9e6', '#fffafd', '#d98fab', '#ffbdd4'],
    needlesDark: ['#1a1016', '#24141c', '#1c1016', '#2a1820', '#301b24', '#170d12', '#3a2432'],
    ribbonA: [
      [7, 'rgba(255,160,200,.04)'],
      [4, 'rgba(255,185,215,.08)'],
      [2, 'rgba(255,205,230,.3)'],
      [0.8, 'rgba(255,240,248,.5)'],
    ],
    ribbonB: [
      [2.6, 'rgba(220,225,255,.09)'],
      [0.9, 'rgba(235,238,255,.36)'],
      [0.35, 'rgba(250,250,255,.6)'],
    ],
    fairyWarm: '#ffe4ee',
    fairyCool: '#e8eaff',
    starCore: ['#ffe1ea', '#fff5f8'],
    starGlow: [255, 214, 230],
    ray: [255, 220, 235],
    beam: [240, 230, 255],
    snowCool: '#f3e8ff',
    snowWarm: '#ffe6ef',
    ambientWarm: [255, 200, 220],
    ambientCool: [200, 190, 255],
  },
  {
    id: 'mint',
    sky: ['#020807', '#04110e', '#081a15', '#030c09'],
    wash: [70, 135, 110],
    ground: [204, 240, 224],
    needlesLit: ['#effff7', '#b9f0d8', '#8fd6b8', '#d8f7e8', '#f7fffb', '#77c6a4', '#aef0d2'],
    needlesDark: ['#0d1a17', '#10241f', '#0d1c18', '#152a24', '#18302a', '#0a1512', '#203a32'],
    ribbonA: [
      [7, 'rgba(120,235,200,.04)'],
      [4, 'rgba(150,245,210,.08)'],
      [2, 'rgba(180,250,225,.28)'],
      [0.8, 'rgba(235,255,248,.48)'],
    ],
    ribbonB: [
      [2.6, 'rgba(240,210,140,.09)'],
      [0.9, 'rgba(250,225,165,.36)'],
      [0.35, 'rgba(255,245,210,.6)'],
    ],
    fairyWarm: '#ffe9b0',
    fairyCool: '#c9ffe8',
    starCore: ['#e8fff2', '#fbfff8'],
    starGlow: [214, 255, 232],
    ray: [210, 255, 230],
    beam: [220, 255, 240],
    snowCool: '#e6fff5',
    snowWarm: '#fff4cc',
    ambientWarm: [210, 255, 225],
    ambientCool: [140, 230, 200],
  },
  {
    id: 'violet',
    sky: ['#04030a', '#0a0716', '#120d26', '#070512'],
    wash: [110, 90, 170],
    ground: [220, 210, 246],
    needlesLit: ['#f6f0ff', '#cfb8ff', '#a98de8', '#e6d9ff', '#fdfaff', '#9176d1', '#c9b3f5'],
    needlesDark: ['#130f1e', '#181426', '#141020', '#1e1930', '#231d38', '#0f0c18', '#2c2544'],
    ribbonA: [
      [7, 'rgba(170,140,255,.04)'],
      [4, 'rgba(190,165,255,.08)'],
      [2, 'rgba(210,190,255,.3)'],
      [0.8, 'rgba(245,240,255,.5)'],
    ],
    ribbonB: [
      [2.6, 'rgba(150,190,255,.09)'],
      [0.9, 'rgba(180,210,255,.36)'],
      [0.35, 'rgba(225,240,255,.6)'],
    ],
    fairyWarm: '#e9dcff',
    fairyCool: '#cfe6ff',
    starCore: ['#f0e6ff', '#fffaff'],
    starGlow: [228, 210, 255],
    ray: [225, 205, 255],
    beam: [228, 240, 255],
    snowCool: '#eee6ff',
    snowWarm: '#ffe9f4',
    ambientWarm: [220, 200, 255],
    ambientCool: [160, 190, 255],
  },
  {
    id: 'ocean',
    sky: ['#01060b', '#03101a', '#062033', '#020b13'],
    wash: [60, 140, 170],
    ground: [190, 230, 240],
    needlesLit: ['#effcff', '#a8ecff', '#6cc4e6', '#d6f6ff', '#f8ffff', '#4fa8cc', '#bfefff'],
    needlesDark: ['#0a1a22', '#0e2430', '#0b1c26', '#122a36', '#15323f', '#08161d', '#1d3a4a'],
    ribbonA: [
      [7, 'rgba(120,230,255,.04)'],
      [4, 'rgba(150,240,255,.08)'],
      [2, 'rgba(180,250,255,.28)'],
      [0.8, 'rgba(235,255,255,.5)'],
    ],
    ribbonB: [
      [2.6, 'rgba(170,210,255,.09)'],
      [0.9, 'rgba(200,225,255,.36)'],
      [0.35, 'rgba(240,250,255,.6)'],
    ],
    fairyWarm: '#d6fff4',
    fairyCool: '#d8f4ff',
    starCore: ['#e8fbff', '#ffffff'],
    starGlow: [210, 245, 255],
    ray: [210, 240, 255],
    beam: [220, 245, 255],
    snowCool: '#e2f7ff',
    snowWarm: '#dffcef',
    ambientWarm: [180, 245, 255],
    ambientCool: [120, 200, 235],
  },
  {
    id: 'copper',
    sky: ['#0b0607', '#170c0d', '#28151a', '#0e080a'],
    wash: [180, 110, 90],
    ground: [255, 220, 200],
    needlesLit: ['#fff2ea', '#ffd0b8', '#e8a98c', '#ffe4d6', '#fffaf4', '#d18f72', '#ffc9ad'],
    needlesDark: ['#1c1112', '#261619', '#1e1214', '#2c191a', '#331d1d', '#180e0f', '#3c2624'],
    ribbonA: [
      [7, 'rgba(255,150,90,.04)'],
      [4, 'rgba(255,175,120,.08)'],
      [2, 'rgba(255,200,160,.3)'],
      [0.8, 'rgba(255,235,220,.5)'],
    ],
    ribbonB: [
      [2.6, 'rgba(255,120,150,.09)'],
      [0.9, 'rgba(255,160,180,.36)'],
      [0.35, 'rgba(255,215,225,.6)'],
    ],
    fairyWarm: '#ffd9b0',
    fairyCool: '#ffc4c9',
    starCore: ['#ffe3cc', '#fff7ef'],
    starGlow: [255, 190, 160],
    ray: [255, 195, 160],
    beam: [255, 210, 190],
    snowCool: '#ffe6dc',
    snowWarm: '#ffdcc0',
    ambientWarm: [255, 180, 140],
    ambientCool: [255, 130, 110],
  },
  {
    id: 'frost',
    sky: ['#05070b', '#0a0e14', '#121a24', '#070b10'],
    wash: [140, 170, 200],
    ground: [235, 242, 250],
    needlesLit: ['#ffffff', '#dbe8f7', '#b9cce4', '#edf4ff', '#ffffff', '#a9bdd8', '#d9e8fa'],
    needlesDark: ['#121820', '#17202a', '#141b24', '#1d2834', '#212e3c', '#0f141b', '#2b3a4c'],
    ribbonA: [
      [7, 'rgba(200,220,255,.04)'],
      [4, 'rgba(215,230,255,.08)'],
      [2, 'rgba(230,240,255,.3)'],
      [0.8, 'rgba(255,255,255,.55)'],
    ],
    ribbonB: [
      [2.6, 'rgba(160,220,255,.09)'],
      [0.9, 'rgba(190,235,255,.36)'],
      [0.35, 'rgba(235,250,255,.6)'],
    ],
    fairyWarm: '#fff3d6',
    fairyCool: '#e6f4ff',
    starCore: ['#fff9e8', '#ffffff'],
    starGlow: [255, 250, 230],
    ray: [255, 250, 230],
    beam: [240, 248, 255],
    snowCool: '#ffffff',
    snowWarm: '#fff2d8',
    ambientWarm: [255, 248, 230],
    ambientCool: [200, 225, 255],
  },
];

function hashSeed(input) {
  const str = String(input || 'xmas');
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 由 treeId 稳定派生：主题配色 + 树形参数 */
function makeVariant(seedStr) {
  const h = hashSeed(seedStr);
  const rng = mulberry32(h ^ 0x9e3779b9);
  const theme = THEMES[Math.floor(rng() * THEMES.length) % THEMES.length];
  return {
    seedId: String(seedStr || 'xmas'),
    theme,
    shape: {
      seed: h,
      tiers: 26 + Math.floor(rng() * 6),
      radius: 172 + rng() * 16,
      twist: 2.32 + rng() * 0.24,
      turnsA: 3.9 + rng() * 0.6,
      turnsB: 4.4 + rng() * 0.7,
      starSize: 12 + rng() * 4,
    },
  };
}

/* 树体在局部坐标系里的关键高度 */
const CROWN_Y = 104;
const FOOT_Y = 548;
const STAR_Y = 76;
const PLATE_BOUNDS = { x0: -252, y0: 34, x1: 252, y1: 622 };

/* ------------------------------------------------------------------ *
 * 挂饰绘制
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
      ctx.lineTo(
        bx + Math.cos(a + side) * r * 0.3,
        by + Math.sin(a + side) * r * 0.3
      );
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
 * 树体几何（固定种子，所有人看到同一棵树）
 * ------------------------------------------------------------------ */

function onBranch(b, f) {
  return {
    x: b.x * f,
    y: b.y + b.drop * Math.pow(f, 0.83) - 11 * f * f * f + b.z * f * 0.16,
  };
}

function buildGeometry(variant) {
  const shape = variant.shape;
  const rng = mulberry32(shape.seed ^ 0x51ed270b);
  const between = (a, b) => a + rng() * (b - a);
  const gauss = () => rng() + rng() + rng() - 1.5;

  const branches = [];
  const TIERS = shape.tiers;

  for (let tier = 0; tier < TIERS; tier++) {
    const u = (tier + 0.3) / TIERS;
    const half = 8 + shape.radius * Math.pow(u, 0.95);
    const y = CROWN_Y + u * (FOOT_Y - CROWN_Y - 26);
    const n = 11 + Math.floor(u * 9);

    for (let j = 0; j < n; j++) {
      const a = (j / n) * TAU + tier * shape.twist + between(-0.1, 0.1);
      const radius = half * between(0.72, 1.06);
      const z = Math.sin(a) * radius;
      const x = Math.cos(a) * radius;

      const arm = {
        x,
        y,
        z,
        radius,
        u,
        drop: between(10, 26) + u * 16,
        shade: Math.sin(a) * 0.5 + 0.5,
        needles: [],
      };

      const num = Math.ceil(10 + radius * 0.24);
      for (let k = 0; k < num; k++) {
        const f = between(0.08, 1);
        const len = between(3, 9) * (1.2 - 0.44 * f) * (1 + 0.26 * u);
        const side = rng() < 0.5 ? -1 : 1;
        arm.needles.push({
          f,
          px: x * f + gauss() * 3.2,
          py: y + arm.drop * Math.pow(f, 0.83) - 11 * f * f * f + z * f * 0.16 + gauss() * 2.9,
          dx: Math.cos(a) * len * (0.2 + rng() * 0.6) + side * len * 0.5,
          dy: -len * between(0.48, 1.15),
          h: rng(),
          w: between(0.35, 0.95),
          frost: rng() < 0.09,
        });
      }

      branches.push(arm);
    }
  }

  branches.sort((a, b) => a.z - b.z);

  /* 挂饰槽位：每个枝条 3 个候选点；挂位顺序按全树均匀分配 */
  const rawSlots = [];
  for (const b of branches) {
    for (let c = 0; c < 3; c++) {
      const f = between(0.3, 0.94);
      const p = onBranch(b, f);
      rawSlots.push({
        x: p.x + between(-3, 3),
        y: p.y + between(-4, 4),
        z: b.z * 0.9 + between(-6, 6),
        baseSize: (3.9 + 2.9 * b.u) * between(0.86, 1.14),
        front: b.z > 0,
      });
    }
  }

  /* 挂位顺序：用固定种子洗牌，让连续 slot 均匀散在整棵树上；
     不论挂多少条祝福，都不会堆在树顶或树边 */
  for (let i = rawSlots.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = rawSlots[i];
    rawSlots[i] = rawSlots[j];
    rawSlots[j] = t;
  }

  /* 两条丝带 + 一条小灯串 */
  const wires = [];
  const wireDefs = [
    { turns: shape.turnsA, offset: -0.62 },
    { turns: shape.turnsB, offset: 1.95 },
    { turns: (shape.turnsA + shape.turnsB) / 2 + 0.1, offset: 0.7 },
  ];
  for (const def of wireDefs) {
    const points = [];
    for (let i = 0; i <= 720; i++) {
      const u = i / 720;
      const a = u * TAU * def.turns + def.offset;
      const r = (6 + 184 * Math.pow(u, 0.9)) * 1.02;
      const z = Math.sin(a) * r;
      points.push({
        x: Math.cos(a) * r,
        y: CROWN_Y - 6 + u * 426 + z * 0.14,
        z,
        front: z >= 0,
      });
    }
    wires.push(points);
  }

  const fairy = [];
  for (let i = 0; i < 720; i += 6) {
    const p = wires[2][i];
    fairy.push({
      x: p.x,
      y: p.y,
      front: p.front,
      phase: i * 0.37,
      size: 1.35 + (i % 5) * 0.2,
      warm: i % 3 === 0,
    });
  }

  return { branches, slots: rawSlots, wires, fairy };
}

/* ------------------------------------------------------------------ *
 * 前景礼物、树顶星、丝带
 * ------------------------------------------------------------------ */

const GIFT_MATS = {
  navy: ['#22395c', '#132942', '#496484', '#dac99e'],
  white: ['#cbd0d4', '#828c9d', '#ebedf1', '#b59966'],
  pale: ['#63809c', '#405a78', '#a5b8c8', '#e3d6af'],
};

const GIFTS = [
  [-188, 541, 25, 30, 12, 'navy'],
  [-166, 537, 18, 23, 10, 'white'],
  [-144, 550, 32, 24, 13, 'pale'],
  [-136, 563, 24, 33, 11, 'navy'],
  [-61, 566, 37, 17, 13, 'white'],
  [-21, 577, 19, 15, 10, 'pale'],
  [30, 566, 34, 28, 14, 'navy'],
  [31, 531, 20, 13, 9, 'white'],
  [92, 557, 18, 15, 7, 'pale'],
];

function drawGift(ctx, [x, y, w, h, k, mat], alpha) {
  const palette = GIFT_MATS[mat];
  const v = k * 0.45;
  ctx.globalAlpha = alpha;

  // 阴影
  const sh = ctx.createRadialGradient(x + w * 0.5, y + 2, 0, x + w * 0.5, y + 2, w * 1.1);
  sh.addColorStop(0, 'rgba(4,10,22,.55)');
  sh.addColorStop(1, 'rgba(4,10,22,0)');
  ctx.fillStyle = sh;
  ctx.beginPath();
  ctx.ellipse(x + w * 0.5, y + 3, w * 1.2, h * 0.18, 0, 0, TAU);
  ctx.fill();

  const poly = (pts, fill) => {
    ctx.beginPath();
    pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  };

  poly([[x, y - h], [x + w, y - h + 2], [x + w, y + 2], [x, y]], palette[0]);
  poly([[x + w, y - h + 2], [x + w + k, y - h - v], [x + w + k, y - v], [x + w, y + 2]], palette[1]);
  poly([[x, y - h], [x + k, y - h - v - 2], [x + w + k, y - h - v], [x + w, y - h + 2]], palette[2]);

  ctx.strokeStyle = 'rgba(200,215,235,.3)';
  ctx.lineWidth = 0.55;
  ctx.beginPath();
  ctx.moveTo(x, y - h);
  ctx.lineTo(x + w, y - h + 2);
  ctx.lineTo(x + w + k, y - h - v);
  ctx.stroke();

  const a = x + w * 0.42;
  const r = w * 0.15;
  poly([[a, y - h + 0.8], [a + r, y - h + 1], [a + r, y + 1], [a, y + 0.7]], palette[3]);
  poly([[a, y - h + 0.8], [a + k, y - h - v - 1], [a + k + r, y - h - v - 1], [a + r, y - h + 1]], palette[3]);

  const knot = [a + k * 0.5 + r * 0.5, y - h - v * 0.5];
  ctx.strokeStyle = palette[3];
  ctx.lineWidth = 1.15;
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(knot[0], knot[1]);
    ctx.bezierCurveTo(
      knot[0] + dir * 9,
      knot[1] - 9,
      knot[0] + dir * 11,
      knot[1] - 1,
      knot[0],
      knot[1]
    );
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function strokeRuns(ctx, points, filter, layers, alphaScale) {
  let run = [];
  const flush = () => {
    if (run.length < 2) {
      run = [];
      return;
    }
    for (const [width, color, alpha] of layers) {
      ctx.globalAlpha = alpha * alphaScale;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      run.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.stroke();
    }
    run = [];
  };

  for (const p of points) {
    if (filter(p)) run.push(p);
    else flush();
  }
  flush();
  ctx.globalAlpha = 1;
}

function drawRibbons(ctx, wires, theme) {
  const strandA = theme.ribbonA;
  const strandB = theme.ribbonB;
  const beadA = theme.needlesLit[0] || '#f2ffff';
  const beadB = theme.starCore[0] || '#ffeabc';

  strokeRuns(ctx, wires[0], (p) => !p.front, strandA, 0.34);
  strokeRuns(ctx, wires[0], (p) => p.front, strandA, 1);
  strokeRuns(ctx, wires[1], (p) => !p.front, strandB, 0.32);
  strokeRuns(ctx, wires[1], (p) => p.front, strandB, 1);

  // 珠子
  for (let strand = 0; strand < 2; strand++) {
    const list = wires[strand];
    for (let i = 3; i < list.length; i += 7) {
      const p = list[i];
      ctx.globalAlpha = p.front ? 0.85 : 0.28;
      ctx.fillStyle = strand === 0 ? beadA : beadB;
      ctx.fillRect(p.x - 0.55, p.y - 0.6, 1.15, 1.25);
    }
  }
  ctx.globalAlpha = 1;
}

/* ------------------------------------------------------------------ *
 * TreeScene
 * ------------------------------------------------------------------ */

export class TreeScene {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{
   *   mode?: 'dark'|'lit',
   *   growth?: number,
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
    this.geo = buildGeometry(this.variant);
    this.sprites = { dark: {}, lit: {} };
    this.ornaments = [];
    this.drawList = [];
    this.flying = [];
    this.flashes = new Map();
    this.bursts = [];
    this.pulseAt = 0;
    this.reveal = null;

    // 点亮后的 3D 环绕
    this.orbit = {
      enabled: false,
      paused: false,
      model: null,
      yaw: 0,
      auto: true,
      dragging: false,
      lastX: 0,
      lastY: 0,
      moved: 0,
      lastInteract: 0,
      flash: 0,
      lastNow: 0,
    };

    this.W = 0;
    this.H = 0;
    this.dpr = 1;
    this.S = 1;
    this.X = 0;
    this.Y0 = 0;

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
    this.resize();
    if (this.mode === 'lit' && !this.reducedMotion) this.setOrbitEnabled(true);

    this._running = false;
    this._lastFrame = 0;
    this._start = false;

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

  /* ---------------- 公开 API ---------------- */

  setMode(mode) {
    if (this.reveal) this._finishReveal();
    this.mode = mode === 'lit' ? 'lit' : 'dark';
    if (this.mode === 'lit') {
      this.bursts.push({ start: performance.now() + 260 });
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
      if (!this.orbit.model) this._buildOrbitModel();
      this.orbit.flash = performance.now();
      this.orbit.lastInteract = performance.now();
    } else {
      this.orbit.dragging = false;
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
    const factor = total <= 60 ? 1.26 : total <= 150 ? 1.04 : total <= 320 ? 0.86 : 0.7;
    const stagger = total <= 120;
    this.ornaments = (Array.isArray(list) ? list : []).map((o, i) => {
      const entry = this._makeOrnament(o);
      entry.born = now + (stagger ? Math.min(i, 90) * 16 : 0);
      return entry;
    });
    // 按 z 从远到近画
    this.drawList = this.ornaments.slice().sort((a, b) => a.z - b.z);
    this._sizeFactor = factor;
    for (const o of this.drawList) o.r = o.baseSize * factor;
  }

  addOrnament(ornament, { from = null } = {}) {
    const entry = this._makeOrnament(ornament);
    entry.born = performance.now();
    const factor = this._sizeFactor || 1;
    entry.r = entry.baseSize * factor;

    return new Promise((resolve) => {
      if (!from || this.reducedMotion) {
        this.ornaments.push(entry);
        this.drawList = this.ornaments.slice().sort((a, b) => a.z - b.z);
        this._flash(entry.id);
        resolve();
        return;
      }
      this.flying.push({
        entry,
        from: { x: from.x, y: from.y },
        start: performance.now(),
        duration: 880,
        resolve,
      });
    });
  }

  removeOrnament(id) {
    this.ornaments = this.ornaments.filter((o) => o.id !== id);
    this.drawList = this.ornaments.slice().sort((a, b) => a.z - b.z);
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
      this.bursts.push({ start: performance.now() + 120 });
      resolveReveal();
      return promise;
    }

    this.mode = 'dark';
    this.reveal = {
      start: performance.now(),
      duration: Math.max(2600, duration),
      short: duration < 6000,
      arrived: false,
      resolve: resolveReveal,
      promise,
    };
    return promise;
  }

  flashOrnament(id) {
    this._flash(id);
  }

  getSlotPoint(slot) {
    const s = this._slotFor(slot);
    if (!s) return null;
    if (this.orbit.enabled && this.mode === 'lit' && !this.reveal && this.orbit.model) {
      const q = this._orbitPoint(s.x, s.y - s.z * 0.16, s.z);
      return { x: q.sx, y: q.sy };
    }
    return { x: this.X + s.x * this.S, y: this.Y0 + s.y * this.S };
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const W = rect.width || window.innerWidth;
    const H = rect.height || window.innerHeight;
    if (W < 2 || H < 2) return;
    if (Math.abs(W - this.W) < 1 && Math.abs(H - this.H) < 1 && this.bg) return;

    this.W = W;
    this.H = H;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(W * this.dpr);
    this.canvas.height = Math.round(H * this.dpr);

    const compact = W / H < 0.85;
    this.compact = compact;
    this.S = compact ? Math.min(W / 580, H / 900) : Math.min(W / 1040, H / 640);
    this.X = compact ? W * 0.5 : W * 0.635;
    this.Y0 = compact ? H * 0.048 : (H - 576 * this.S) / 2 - 40 * this.S;

    this._buildBackground();
    this._buildPlates();
    this._initSnow();
    this._layout = null;
  }

  destroy() {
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

  /* ---------------- 内部：尺寸与缓存 ---------------- */

  _onResize() {
    clearTimeout(this._resizeTimer);
    this._resizeTimer = setTimeout(() => this.resize(), 160);
  }

  _onVisibility() {
    if (document.hidden) {
      this._running = false;
      if (this._raf) cancelAnimationFrame(this._raf);
      this._raf = null;
    } else {
      this._startLoop();
    }
  }

  _buildSprites() {
    for (const mode of ['dark', 'lit']) {
      for (const color of COLORS) {
        const p = PALETTES[color];
        for (const shape of SHAPES) {
          const cv = makeCanvas(256, 256);
          const c = cv.getContext('2d');
          c.scale(2, 2);
          c.translate(64, 64);

          const g = c.createRadialGradient(0, 0, 0, 0, 0, 61);
          g.addColorStop(0, rgba(...hexToRgb(p.glow), mode === 'lit' ? 0.62 : 0.3));
          g.addColorStop(0.26, rgba(...hexToRgb(p.glow), mode === 'lit' ? 0.24 : 0.11));
          g.addColorStop(1, rgba(...hexToRgb(p.glow), 0));
          c.fillStyle = g;
          c.beginPath();
          c.arc(0, 0, 61, 0, TAU);
          c.fill();

          c.globalAlpha = mode === 'lit' ? 1 : 0.86;
          paintOrnament(c, shape, color, 20);
          c.globalAlpha = 1;
          this.sprites[mode][`${color}:${shape}`] = cv;
        }
      }
    }
  }

  _buildBackground() {
    const { W, H, dpr, X, Y0, S } = this;
    const cv = makeCanvas(W * dpr, H * dpr);
    const c = cv.getContext('2d');
    c.scale(dpr, dpr);
    const theme = this.theme;
    const rng = mulberry32((this.variant.shape.seed ^ 0x77219) >>> 0);
    const between = (a, b) => a + rng() * (b - a);
    const rgba = (rgb, a) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;

    const sky = c.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, theme.sky[0]);
    sky.addColorStop(0.42, theme.sky[1]);
    sky.addColorStop(0.8, theme.sky[2]);
    sky.addColorStop(1, theme.sky[3]);
    c.fillStyle = sky;
    c.fillRect(0, 0, W, H);

    // 树后的冷光雾气
    const wash = (x, y, r, stops, rx = 1, ry = 1) => {
      c.save();
      c.translate(x, y);
      c.scale(rx, ry);
      const g = c.createRadialGradient(0, 0, 0, 0, 0, r);
      for (const [k, col] of stops) g.addColorStop(k, col);
      c.fillStyle = g;
      c.fillRect(-r, -r, 2 * r, 2 * r);
      c.restore();
    };

    wash(X, Y0 + 300 * S, 430 * S, [
      [0, rgba(theme.wash, 0.22)],
      [0.4, rgba(theme.wash, 0.12)],
      [0.78, rgba(theme.wash, 0.05)],
      [1, rgba(theme.wash, 0)],
    ], 1.25, 1);

    // 星星
    const starCount = Math.round(Math.min(1200, (W * H) / 1100));
    const starTint = theme.ambientCool;
    for (let i = 0; i < starCount; i++) {
      const x = rng() * W;
      const y = rng() * H * 0.9;
      const r = between(0.35, 1.5);
      c.fillStyle = rgba(starTint, between(0.05, 0.42).toFixed(3));
      c.fillRect(x, y, r, r);
    }
    // 少量亮星
    for (let i = 0; i < 24; i++) {
      const x = rng() * W;
      const y = rng() * H * 0.55;
      wash(x, y, between(1.4, 5), [
        [0, rgba(theme.ambientCool, 0.35)],
        [0.5, rgba(theme.ambientCool, 0.12)],
        [1, rgba(theme.ambientCool, 0)],
      ]);
    }

    // 地平线的雪地
    const gy = Y0 + 556 * S;
    wash(X, gy, 370 * S, [
      [0, rgba(theme.ground, 0.28)],
      [0.38, rgba(theme.ground, 0.15)],
      [0.72, rgba(theme.ground, 0.06)],
      [1, rgba(theme.ground, 0)],
    ], 1.6, 0.28);

    for (let i = 0; i < 3200; i++) {
      const x = (rng() - 0.5) * 560 * S + X;
      const spread = 26 + Math.abs(x - X) * 0.08;
      const dy = (rng() - 0.5) * 2.2 * spread;
      const fall = Math.max(0, 1 - Math.abs(dy) / (spread * 1.15));
      if (fall <= 0.02) continue;
      const y = gy + dy;
      const r = between(0.3, 1.2);
      c.fillStyle = rgba(theme.ground, (between(0.06, 0.34) * fall).toFixed(3));
      c.fillRect(x, y, r * 1.8, r * 0.7);
    }

    this.bg = cv;
  }

  _buildPlates() {
    const { W, H, dpr, X, Y0, S } = this;
    const bx = X + PLATE_BOUNDS.x0 * S;
    const by = Y0 + PLATE_BOUNDS.y0 * S;
    const bw = (PLATE_BOUNDS.x1 - PLATE_BOUNDS.x0) * S;
    const bh = (PLATE_BOUNDS.y1 - PLATE_BOUNDS.y0) * S;
    this.plateRect = { bx, by, bw, bh };

    const make = (mode) => {
      const cv = makeCanvas(bw * dpr, bh * dpr);
      const c = cv.getContext('2d');
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.translate(-bx, -by);
      c.translate(X, Y0);
      c.scale(S, S);
      this._drawTree(c, mode);
      return cv;
    };

    this.plateDark = make('dark');
    this.plateLit = make('lit');
    this.plateTemp = makeCanvas(bw * dpr, bh * dpr);
    // 画布尺寸变了以后，旧的屏幕坐标全部作废
    this._layout = null;
  }

  _drawTree(c, mode) {
    const lit = mode === 'lit';
    const { wires, branches } = this.geo;
    const theme = this.theme;
    const spineLit = hexToRgb(theme.needlesLit[4] || '#cbd8e6');
    const spineDark = [56, 88, 124];
    const frostColor = theme.needlesLit[0] || '#f6fbff';

    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';

    if (lit) {
      // 针叶背后的柔光，把「线」聚成「团」，树看起来更厚
      const inner = c.createRadialGradient(0, 300, 8, 0, 330, 220);
      inner.addColorStop(0, `rgba(${theme.ambientWarm[0]},${theme.ambientWarm[1]},${theme.ambientWarm[2]},.10)`);
      inner.addColorStop(0.5, `rgba(${theme.ambientCool[0]},${theme.ambientCool[1]},${theme.ambientCool[2]},.05)`);
      inner.addColorStop(1, 'rgba(150,190,240,0)');
      c.fillStyle = inner;
      c.fillRect(-230, 80, 460, 500);
    }

    for (const b of branches) {
      // 枝干
      const pts = [];
      for (let i = 0; i <= 8; i++) pts.push(onBranch(b, i / 8));
      c.beginPath();
      pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
      c.strokeStyle = lit
        ? `rgba(${spineLit[0]},${spineLit[1]},${spineLit[2]},${(0.14 + 0.28 * b.shade).toFixed(3)})`
        : `rgba(${spineDark[0]},${spineDark[1]},${spineDark[2]},${(0.16 + 0.24 * b.shade).toFixed(3)})`;
      c.lineWidth = lit ? 0.7 : 0.8;
      c.stroke();

      const palette = lit ? theme.needlesLit : theme.needlesDark;
      for (const n of b.needles) {
        const midX = n.px + n.dx * 0.46;
        const midY = n.py + n.dy * 0.46;
        const tipX = n.px + n.dx;
        const tipY = n.py + n.dy;
        const alpha = lit
          ? (0.28 + 0.55 * b.shade) * (0.55 + 0.45 * n.h)
          : (0.4 + 0.5 * b.shade) * (0.62 + 0.38 * n.h);
        c.globalAlpha = alpha;
        c.strokeStyle = palette[Math.floor(n.h * palette.length) % palette.length];
        c.lineWidth = n.w * (lit ? 1 : 0.9);
        c.beginPath();
        c.moveTo(n.px, n.py);
        c.lineTo(midX, midY);
        c.lineTo(tipX, tipY);
        c.stroke();

        if (lit && n.frost && b.z > 0) {
          c.globalAlpha = 0.4;
          c.fillStyle = frostColor;
          c.fillRect(tipX, tipY, 0.85, 0.85);
        }
      }
    }
    c.globalAlpha = 1;

    if (lit) {
      c.globalCompositeOperation = 'lighter';
      const glow = c.createRadialGradient(0, 330, 10, 0, 320, 210);
      glow.addColorStop(0, `rgba(${theme.ambientWarm[0]},${theme.ambientWarm[1]},${theme.ambientWarm[2]},.10)`);
      glow.addColorStop(0.55, `rgba(${theme.ambientCool[0]},${theme.ambientCool[1]},${theme.ambientCool[2]},.05)`);
      glow.addColorStop(1, 'rgba(120,160,220,0)');
      c.fillStyle = glow;
      c.fillRect(-230, 90, 460, 480);

      drawRibbons(c, wires, theme);
      c.globalCompositeOperation = 'source-over';

      for (const gift of GIFTS) drawGift(c, gift, 1);
    } else {
      // 暗态下不画丝带，让针叶的轮廓自己说话
      for (const gift of GIFTS) drawGift(c, gift, 0.24);
    }

    c.restore();
  }

  _initSnow() {
    const rng = mulberry32(3301);
    const count = this.compact ? 90 : 150;
    this.snow = [];
    for (let i = 0; i < count; i++) {
      this.snow.push({
        x: rng() * this.W,
        y: rng() * this.H,
        d: rng(),
        p: rng() * TAU,
        v: 0.55 + rng() * 0.9,
      });
    }
  }

  /* ---------------- 内部：数据映射 ---------------- */

  _slotFor(slot) {
    const slots = this.geo.slots;
    if (!slots.length) return null;
    const idx = ((slot % slots.length) + slots.length) % slots.length;
    return slots[idx];
  }

  _makeOrnament(o) {
    const s = this._slotFor(Number(o.slot) || 0) || {
      x: 0,
      y: 300,
      z: 0,
      baseSize: 5,
    };
    return {
      id: String(o.id || `o_${o.slot}`),
      shape: SHAPES.includes(o.shape) ? o.shape : 'ball',
      color: COLORS.includes(o.color) ? o.color : 'gold',
      slot: Number(o.slot) || 0,
      x: s.x,
      y: s.y,
      z: s.z,
      baseSize: s.baseSize,
      r: s.baseSize,
      phase: (Number(o.slot) || 0) * 2.399,
      born: performance.now(),
    };
  }

  _sizeFactorFor(total) {
    return total <= 60 ? 1.26 : total <= 150 ? 1.04 : total <= 320 ? 0.86 : 0.7;
  }

  _flash(id) {
    this.flashes.set(id, performance.now() + 1700);
  }

  _finishReveal() {
    const r = this.reveal;
    this.reveal = null;
    this.mode = 'lit';
    this.bursts.push({ start: performance.now() + 280 });
    if (!this.reducedMotion) this.setOrbitEnabled(true);
    if (r) r.resolve();
  }

  /* ---------------- 内部：交互 ---------------- */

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
    if (this.orbit.moved > 8) this._suppressClick = performance.now() + 80;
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
      const reach = Math.max(11, o.rs * 1.7);
      if (d < reach && d < bestD) {
        best = o;
        bestD = d;
      }
    }
    return best;
  }

  /* ---------------- 内部：渲染 ---------------- */

  _startLoop() {
    if (this._running) return;
    this._running = true;
    this._raf = requestAnimationFrame(this._frame);
  }

  _frame(now) {
    if (!this._running) return;
    this._render(now);
    this._raf = requestAnimationFrame(this._frame);
  }

  _render(now) {
    const { ctx, W, H, dpr, X, Y0, S } = this;
    const time = now / 1000;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (this.bg) ctx.drawImage(this.bg, 0, 0, W, H);

    if (this.orbit.enabled && this.mode === 'lit' && !this.reveal) {
      this._renderOrbit(now, time);
      return;
    }

    let revealP = 0;
    let frontLocal = null;
    let ceremony = false;
    let ascend = 0;
    if (this.reveal) {
      const raw = (now - this.reveal.start) / this.reveal.duration;
      revealP = clamp(raw);
      ceremony = !this.reveal.short;
      if (ceremony) {
        // 一颗大五角星从树底螺旋上升到树顶，到达树顶的瞬间整棵树点亮
        ascend = clamp((revealP - 0.08) / 0.56);
        const lightP = clamp((revealP - 0.64) / 0.28);
        if (lightP > 0) frontLocal = lerp(624, 36, sm(lightP));
        if (revealP >= 0.66 && !this.reveal.arrived) {
          this.reveal.arrived = true;
          this.pulseAt = now;
        }
      } else {
        const climb = sm(clamp((revealP - 0.1) / 0.6));
        frontLocal = lerp(624, 36, climb);
      }
      if (raw >= 1) this._finishReveal();
    }

    const litFull = this.mode === 'lit' && !this.reveal;
    const litAmount = litFull
      ? 1
      : ceremony
        ? sm(clamp((revealP - 0.64) / 0.22))
        : revealP * 0.9;

    if (litFull) {
      this._drawPlate(this.plateLit);
    } else {
      this._drawPlate(this.plateDark);
      if (this.reveal && frontLocal != null) this._drawRevealPlate(frontLocal, revealP);
    }

    if (litAmount > 0) this._drawAmbient(litAmount, time);

    const starIntensity = litFull
      ? 1
      : ceremony
        ? sm(clamp((revealP - 0.64) / 0.16))
        : revealP > 0.55
          ? sm((revealP - 0.55) / 0.2)
          : 0;
    this._drawStar(starIntensity, time);

    if (this.reveal && ceremony) this._drawRevealStar(revealP, ascend, time);

    if (litAmount > 0.02) this._drawFairy(litAmount, frontLocal, time);

    this._drawOrnaments(now, litFull, frontLocal, time);
    this._drawFlying(now, time);
    this._drawBursts(now);
    this._drawSnow(time, litAmount);

    // 挂上挂饰时整棵树的轻微呼吸
    if (this.pulseAt) {
      const age = now - this.pulseAt;
      if (age < 1400) {
        const a = (1 - age / 1400) * 0.06;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const g = ctx.createRadialGradient(X, Y0 + 320 * S, 0, X, Y0 + 320 * S, 300 * S);
        g.addColorStop(0, `rgba(${this.theme.starGlow[0]},${this.theme.starGlow[1]},${this.theme.starGlow[2]},${a})`);
        g.addColorStop(1, `rgba(${this.theme.starGlow[0]},${this.theme.starGlow[1]},${this.theme.starGlow[2]},0)`);
        ctx.fillStyle = g;
        ctx.fillRect(X - 320 * S, Y0 - 20 * S, 640 * S, 660 * S);
        ctx.restore();
      } else {
        this.pulseAt = 0;
      }
    }
  }

  /* ---------------- 内部：3D 环绕 ---------------- */

  _buildOrbitModel() {
    const geo = this.geo;
    const theme = this.theme;
    const needles = [];
    let ni = 0;
    for (const b of geo.branches) {
      for (const n of b.needles) {
        ni++;
        if (ni % 2 !== 0) continue;
        needles.push({
          x: n.px,
          y: n.py - b.z * n.f * 0.16,
          z: b.z * n.f,
          color: theme.needlesLit[Math.floor(n.h * theme.needlesLit.length) % theme.needlesLit.length],
          w: n.w,
          h: n.h,
        });
      }
    }

    const branches = [];
    for (const b of geo.branches) {
      const pts = [];
      for (let i = 0; i <= 6; i++) {
        const f = i / 6;
        pts.push({
          x: b.x * f,
          y: b.y + b.drop * Math.pow(f, 0.83) - 11 * f * f * f,
          z: b.z * f,
        });
      }
      branches.push(pts);
    }

    const ribbons = [];
    for (let s = 0; s < 2; s++) {
      const pts = geo.wires[s];
      const list = [];
      for (let i = 0; i < pts.length; i += 4) {
        const p = pts[i];
        list.push({ x: p.x, y: p.y - p.z * 0.14, z: p.z });
      }
      ribbons.push(list);
    }

    const fairy = geo.fairy.map((p) => ({
      x: p.x,
      y: p.y - p.z * 0.14,
      z: p.z,
      phase: p.phase,
      size: p.size,
      warm: p.warm,
      front: p.front,
    }));

    this.orbit.model = { needles, branches, ribbons, fairy, star: { x: 0, y: STAR_Y, z: 0 } };
  }

  _orbitPoint(x, y, z) {
    const c = this._orbitCos || 1;
    const s = this._orbitSin || 0;
    const rx = x * c - z * s;
    const rz = x * s + z * c;
    const persp = 560 / (560 + rz * 0.9);
    return {
      sx: this.X + rx * this.S * persp,
      sy: this.Y0 + (300 + (y - 300) * persp) * this.S,
      persp,
      rz,
      depth: clamp((persp - 0.62) / 0.62, 0, 1),
    };
  }

  _renderOrbit(now, time) {
    const { ctx, X, Y0, S } = this;
    const theme = this.theme;
    const orbit = this.orbit;
    const model = orbit.model;
    if (!model) return;

    const dt = Math.min(0.05, Math.max(0, (now - (orbit.lastNow || now)) / 1000));
    orbit.lastNow = now;
    if (!orbit.dragging && now - orbit.lastInteract > 1800) {
      orbit.yaw += dt * 0.16;
    }
    this._orbitCos = Math.cos(orbit.yaw);
    this._orbitSin = Math.sin(orbit.yaw);

    const fresh = now - orbit.flash < 420;

    // 地面暖光
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const glow = ctx.createRadialGradient(X, Y0 + 340 * S, 0, X, Y0 + 340 * S, 330 * S);
    glow.addColorStop(0, `rgba(${theme.ambientWarm[0]},${theme.ambientWarm[1]},${theme.ambientWarm[2]},.10)`);
    glow.addColorStop(0.5, `rgba(${theme.ambientCool[0]},${theme.ambientCool[1]},${theme.ambientCool[2]},.06)`);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(X - 360 * S, Y0 - 40 * S, 720 * S, 680 * S);
    ctx.restore();

    // 树枝（远到近）
    const branchDraw = model.branches.map((pts) => {
      const proj = pts.map((p) => this._orbitPoint(p.x, p.y, p.z));
      let rz = 0;
      for (const p of proj) rz += p.rz;
      return { proj, rz: rz / proj.length };
    });
    branchDraw.sort((a, b) => b.rz - a.rz);
    ctx.lineWidth = Math.max(0.4, 0.65 * S);
    const spineRgb = hexToRgb(theme.needlesLit[4] || '#cbd8e6');
    for (const item of branchDraw) {
      const p0 = item.proj[0];
      const a = 0.05 + p0.depth * 0.2;
      ctx.strokeStyle = `rgba(${spineRgb[0]},${spineRgb[1]},${spineRgb[2]},${a})`;
      ctx.beginPath();
      item.proj.forEach((p, i) => (i ? ctx.lineTo(p.sx, p.sy) : ctx.moveTo(p.sx, p.sy)));
      ctx.stroke();
    }

    // 针叶：按深度分 10 层，从远到近画点
    const BANDS = 10;
    const buckets = Array.from({ length: BANDS }, () => []);
    for (let i = 0; i < model.needles.length; i++) {
      const p = model.needles[i];
      const q = this._orbitPoint(p.x, p.y, p.z);
      const bucket = Math.min(BANDS - 1, Math.max(0, Math.floor(q.depth * BANDS)));
      buckets[bucket].push({ p, q });
    }
    for (let band = BANDS - 1; band >= 0; band--) {
      for (const { p, q } of buckets[band]) {
        ctx.globalAlpha = (0.2 + q.depth * 0.55) * (0.5 + 0.5 * p.h);
        ctx.fillStyle = p.color;
        const size = Math.max(0.65, p.w * 1.05 * S * q.persp);
        ctx.fillRect(q.sx, q.sy, size, size);
      }
    }
    ctx.globalAlpha = 1;

    // 灯带
    for (let s = 0; s < model.ribbons.length; s++) {
      const list = model.ribbons[s];
      const proj = list.map((p) => this._orbitPoint(p.x, p.y, p.z));
      const layers =
        s === 0
          ? [[2.4, theme.ribbonA[2][1]], [0.9, theme.ribbonA[3][1]]]
          : [[2, theme.ribbonB[1][1]], [0.7, theme.ribbonB[2][1]]];
      for (let i = 1; i < proj.length; i++) {
        const p = proj[i];
        const alpha = (0.2 + p.depth * 0.7) * (0.6 + 0.4 * Math.sin(time * 1.6 + i * 0.2));
        ctx.globalAlpha = Math.max(0, alpha);
        for (const [w, col] of layers) {
          ctx.strokeStyle = col;
          ctx.lineWidth = w * S * p.persp;
          ctx.beginPath();
          ctx.moveTo(proj[i - 1].sx, proj[i - 1].sy);
          ctx.lineTo(p.sx, p.sy);
          ctx.stroke();
        }
      }
    }
    ctx.globalAlpha = 1;

    // 挂饰
    const layout = [];
    const orn = [];
    for (const o of this.drawList) {
      const q = this._orbitPoint(o.x, o.y - o.z * 0.16, o.z);
      orn.push({ o, q });
    }
    orn.sort((a, b) => b.q.rz - a.q.rz);
    for (const { o, q } of orn) {
      const sprite = this.sprites.lit[`${o.color}:${o.shape}`];
      const size = 128 * (o.r / 20) * S * q.persp;
      const sway = this.reducedMotion ? 0 : Math.sin(time * 0.8 + o.phase) * 0.6;
      const sx = q.sx + sway * S;
      const sy = q.sy;
      const fade = 0.55 + q.depth * 0.45;
      ctx.globalAlpha = fade;
      ctx.drawImage(sprite, sx - size / 2, sy - size / 2, size, size);
      if (q.depth > 0.35) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = fade * 0.22;
        ctx.drawImage(sprite, sx - size / 2, sy - size / 2, size, size);
        ctx.restore();
      }
      const flashUntil = this.flashes.get(o.id);
      if (flashUntil && flashUntil > now) {
        const p = 1 - (flashUntil - now) / 1700;
        ctx.strokeStyle = `rgba(255,242,206,${(1 - p) * 0.8})`;
        ctx.lineWidth = Math.max(0.5, 1.2 * S);
        ctx.beginPath();
        ctx.arc(sx, sy, (o.r * S + 4) * (1 + p * 1.6), 0, TAU);
        ctx.stroke();
        layout.push({ id: o.id, sx, sy, rs: o.r * S * q.persp });
      } else {
        layout.push({ id: o.id, sx, sy, rs: o.r * S * q.persp });
      }
    }
    ctx.globalAlpha = 1;

    // 灯串
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of model.fairy) {
      const q = this._orbitPoint(p.x, p.y, p.z);
      const tw = 0.35 + 0.65 * Math.pow(Math.sin(time * 1.8 + p.phase), 2);
      const a = tw * (0.3 + q.depth * 0.7);
      ctx.globalAlpha = a;
      ctx.fillStyle = p.warm ? theme.fairyWarm : theme.fairyCool;
      const r = p.size * S * q.persp * 0.9;
      ctx.beginPath();
      ctx.arc(q.sx, q.sy, r, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
    ctx.globalAlpha = 1;

    // 树顶星
    const star = this._orbitPoint(model.star.x, model.star.y, model.star.z);
    const starR = this.variant.shape.starSize * S * star.persp;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const sg = ctx.createRadialGradient(star.sx, star.sy, 0, star.sx, star.sy, starR * 7);
    sg.addColorStop(0, `rgba(${theme.starGlow[0]},${theme.starGlow[1]},${theme.starGlow[2]},.85)`);
    sg.addColorStop(0.3, `rgba(${theme.starGlow[0]},${theme.starGlow[1]},${theme.starGlow[2]},.22)`);
    sg.addColorStop(1, `rgba(${theme.starGlow[0]},${theme.starGlow[1]},${theme.starGlow[2]},0)`);
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(star.sx, star.sy, starR * 7, 0, TAU);
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.translate(star.sx, star.sy);
    ctx.rotate(Math.sin(time * 0.4) * 0.02);
    const verts = [];
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const k = i % 2 ? 0.46 : 1;
      verts.push([Math.cos(a) * starR * k, Math.sin(a) * starR * k]);
    }
    for (let i = 0; i < 10; i++) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(verts[i][0], verts[i][1]);
      ctx.lineTo(verts[(i + 1) % 10][0], verts[(i + 1) % 10][1]);
      ctx.closePath();
      ctx.fillStyle = i % 2 ? theme.starCore[0] : theme.starCore[1];
      ctx.fill();
    }
    ctx.restore();

    // 树下礼物
    ctx.save();
    ctx.translate(X, Y0);
    ctx.scale(S, S);
    for (const gift of GIFTS) drawGift(ctx, gift, 0.85);
    ctx.restore();

    this._drawSnow(time, 1);
    this._layout = layout;

    // 刚切到 3D 时的一下闪光
    if (fresh) {
      const p = (now - orbit.flash) / 420;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const f = ctx.createRadialGradient(X, Y0 + 300 * S, 0, X, Y0 + 300 * S, 320 * S);
      f.addColorStop(0, `rgba(${theme.starGlow[0]},${theme.starGlow[1]},${theme.starGlow[2]},${(1 - p) * 0.35})`);
      f.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = f;
      ctx.fillRect(X - 360 * S, Y0 - 40 * S, 720 * S, 700 * S);
      ctx.restore();
    }
  }

  _drawPlate(plate) {
    if (!plate) return;
    const { ctx } = this;
    const { bx, by, bw, bh } = this.plateRect;
    ctx.drawImage(plate, 0, 0, plate.width, plate.height, bx, by, bw, bh);
  }

  _drawRevealPlate(frontLocal, revealP) {
    const { ctx, Y0, S, dpr } = this;
    const { bx, by, bw, bh } = this.plateRect;
    const temp = this.plateTemp;
    const c = temp.getContext('2d');

    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'source-over';
    c.clearRect(0, 0, temp.width, temp.height);
    c.drawImage(this.plateLit, 0, 0);

    const frontScreen = Y0 + frontLocal * S;
    const rel = (frontScreen - by) * dpr;
    const featherTop = 110 * dpr;
    const featherBottom = 50 * dpr;

    c.globalCompositeOperation = 'destination-in';
    const grad = c.createLinearGradient(0, rel - featherTop, 0, rel + featherBottom);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,1)');
    c.fillStyle = grad;
    c.fillRect(0, 0, temp.width, temp.height);
    c.globalCompositeOperation = 'source-over';

    ctx.drawImage(temp, 0, 0, temp.width, temp.height, bx, by, bw, bh);

    // 点亮前沿的暖光
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const sy = frontScreen;
    const topFade = clamp((frontLocal - 70) / 100);
    const endFade = 1 - sm(clamp((revealP - 0.82) / 0.18));
    const glowAlpha = 0.26 * (1 - revealP * 0.4) * topFade * endFade;
    const glow = ctx.createLinearGradient(0, sy - 150 * S, 0, sy + 40 * S);
    glow.addColorStop(0, 'rgba(255,225,170,0)');
    glow.addColorStop(0.72, `rgba(255,228,178,${glowAlpha})`);
    glow.addColorStop(1, 'rgba(255,240,210,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(this.X - 280 * S, sy - 160 * S, 560 * S, 210 * S);

    const lineAlpha = 0.42 * (1 - revealP * 0.5) * topFade * endFade;
    if (lineAlpha > 0.01) {
      const line = ctx.createLinearGradient(this.X - 220 * S, 0, this.X + 220 * S, 0);
      line.addColorStop(0, 'rgba(255,236,190,0)');
      line.addColorStop(0.5, `rgba(255,240,205,${lineAlpha})`);
      line.addColorStop(1, 'rgba(255,236,190,0)');
      ctx.fillStyle = line;
      ctx.fillRect(this.X - 230 * S, sy - 1.5 * S, 460 * S, 3 * S);
    }
    ctx.restore();
  }

  _drawAmbient(lit, time) {
    const { ctx, X, Y0, S } = this;
    const theme = this.theme;
    const pulse = this.reveal ? 0.85 + Math.sin(time * 3) * 0.15 : 1;
    const warm = theme.ambientWarm;
    const cool = theme.ambientCool;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    const g = ctx.createRadialGradient(X, Y0 + 320 * S, 0, X, Y0 + 320 * S, 380 * S);
    g.addColorStop(0, `rgba(${warm[0]},${warm[1]},${warm[2]},${0.09 * lit * pulse})`);
    g.addColorStop(0.45, `rgba(${cool[0]},${cool[1]},${cool[2]},${0.05 * lit})`);
    g.addColorStop(1, `rgba(${cool[0]},${cool[1]},${cool[2]},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(X - 400 * S, Y0 - 60 * S, 800 * S, 760 * S);

    const ground = ctx.createRadialGradient(X, Y0 + 552 * S, 0, X, Y0 + 552 * S, 300 * S);
    ground.addColorStop(0, `rgba(${warm[0]},${warm[1]},${warm[2]},${0.26 * lit})`);
    ground.addColorStop(0.5, `rgba(${cool[0]},${cool[1]},${cool[2]},${0.09 * lit})`);
    ground.addColorStop(1, `rgba(${cool[0]},${cool[1]},${cool[2]},0)`);
    ctx.fillStyle = ground;
    ctx.fillRect(X - 360 * S, Y0 + 552 * S - 300 * S, 720 * S, 600 * S);

    ctx.restore();
  }

  /** 点亮揭幕时沿着树螺旋上升的大五角星 */
  _revealStarPoint(t) {
    const e = sm(t);
    const angle = 0.5 + t * TAU * 2.05;
    const radius = lerp(176, 3, Math.pow(t, 1.35));
    return {
      x: Math.cos(angle) * radius,
      y: lerp(568, STAR_Y, e),
      z: Math.sin(angle) * radius,
    };
  }

  _drawRevealStar(revealP, ascend, time) {
    if (!this.reveal) return;
    const t = clamp(ascend, 0, 1);
    if (t <= 0) return;
    const { ctx, X, Y0, S } = this;
    const theme = this.theme;
    const p = this._revealStarPoint(t);
    const scale = 1 + p.z / 800;
    const sx = X + p.x * S * scale;
    const sy = Y0 + p.y * S;
    const base = (21 + 7 * Math.sin(t * Math.PI)) * S * scale;
    const fade = t >= 1 ? clamp(1 - (revealP - 0.64) / 0.14) : 1;
    if (fade <= 0.01) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // 星轨：顺着螺旋留下渐隐的小星星
    for (let k = 13; k >= 1; k--) {
      const tt = t - k * 0.017;
      if (tt <= 0) continue;
      const q = this._revealStarPoint(tt);
      const qs = 1 + q.z / 800;
      const qx = X + q.x * S * qs;
      const qy = Y0 + q.y * S;
      const a = (1 - k / 14) * 0.34 * fade;
      const r = base * (0.16 + 0.12 * (1 - k / 14));
      ctx.globalAlpha = a;
      ctx.translate(qx, qy);
      starPath(ctx, r);
      ctx.fillStyle = theme.starCore[0];
      ctx.fill();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }

    // 光晕
    ctx.globalAlpha = 1;
    const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, base * 6);
    glow.addColorStop(0, `rgba(${theme.starGlow[0]},${theme.starGlow[1]},${theme.starGlow[2]},${0.75 * fade})`);
    glow.addColorStop(0.25, `rgba(${theme.starGlow[0]},${theme.starGlow[1]},${theme.starGlow[2]},${0.28 * fade})`);
    glow.addColorStop(1, `rgba(${theme.starGlow[0]},${theme.starGlow[1]},${theme.starGlow[2]},0)`);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(sx, sy, base * 6, 0, TAU);
    ctx.fill();

    // 五角星本体
    ctx.translate(sx, sy);
    ctx.rotate(Math.sin(time * 1.2) * 0.12);
    const verts = [];
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const k = i % 2 ? 0.46 : 1;
      verts.push([Math.cos(a) * base * k, Math.sin(a) * base * k]);
    }
    ctx.globalAlpha = fade;
    for (let i = 0; i < 10; i++) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(verts[i][0], verts[i][1]);
      ctx.lineTo(verts[(i + 1) % 10][0], verts[(i + 1) % 10][1]);
      ctx.closePath();
      ctx.fillStyle = i % 2 ? theme.starCore[0] : theme.starCore[1];
      ctx.fill();
    }
    ctx.restore();
  }

  _drawStar(intensity, time) {
    const { ctx, X, Y0, S } = this;
    const theme = this.theme;
    const x = X;
    const y = Y0 + STAR_Y * S;
    const r = this.variant.shape.starSize * S;
    const core = hexToRgb(theme.starCore[0]);
    const coreHi = hexToRgb(theme.starCore[1]);
    const glow = theme.starGlow;
    const ray = theme.ray;
    const beam = theme.beam;

    if (intensity <= 0.02) {
      ctx.save();
      ctx.globalAlpha = 0.42;
      ctx.translate(x, y);
      starPath(ctx, r * 0.86);
      ctx.fillStyle = `rgba(${core[0]},${core[1]},${core[2]},.42)`;
      ctx.fill();
      ctx.strokeStyle = `rgba(${glow[0]},${glow[1]},${glow[2]},.34)`;
      ctx.lineWidth = Math.max(0.5, 0.7 * S);
      ctx.stroke();
      ctx.restore();
      return;
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(x, y, 0, x, y, 90 * S);
    g.addColorStop(0, `rgba(${glow[0]},${glow[1]},${glow[2]},${0.92 * intensity})`);
    g.addColorStop(0.16, `rgba(${glow[0]},${glow[1]},${glow[2]},${0.4 * intensity})`);
    g.addColorStop(0.52, `rgba(${glow[0]},${glow[1]},${glow[2]},${0.11 * intensity})`);
    g.addColorStop(1, `rgba(${glow[0]},${glow[1]},${glow[2]},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, 90 * S, 0, TAU);
    ctx.fill();

    // 星芒
    for (let i = 0; i < 9; i++) {
      const a = i * 0.72 + 0.13 + Math.sin(time * 0.6 + i) * 0.01;
      const len = (26 + (i % 3) * 15 + Math.sin(time * 1.4 + i * 2) * 5) * S;
      ctx.strokeStyle = `rgba(${ray[0]},${ray[1]},${ray[2]},${0.34 * intensity})`;
      ctx.lineWidth = Math.max(0.4, 0.6 * S);
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * r * 1.1, y + Math.sin(a) * r * 1.1);
      ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      ctx.stroke();
    }

    // 横向光束
    const beamGrad = ctx.createLinearGradient(x - 220 * S, 0, x + 220 * S, 0);
    beamGrad.addColorStop(0, `rgba(${beam[0]},${beam[1]},${beam[2]},0)`);
    beamGrad.addColorStop(0.47, `rgba(${beam[0]},${beam[1]},${beam[2]},${0.12 * intensity})`);
    beamGrad.addColorStop(0.5, `rgba(${glow[0]},${glow[1]},${glow[2]},${0.55 * intensity})`);
    beamGrad.addColorStop(1, `rgba(${beam[0]},${beam[1]},${beam[2]},0)`);
    ctx.fillStyle = beamGrad;
    ctx.fillRect(x - 220 * S, y - 0.5 * S, 440 * S, 1 * S);
    ctx.restore();

    // 星星本体
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.sin(time * 0.4) * 0.015);
    const verts = [];
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const k = i % 2 ? 0.48 : 1;
      verts.push([Math.cos(a) * r * k, Math.sin(a) * r * k]);
    }
    for (let i = 0; i < 10; i++) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(verts[i][0], verts[i][1]);
      ctx.lineTo(verts[(i + 1) % 10][0], verts[(i + 1) % 10][1]);
      ctx.closePath();
      ctx.fillStyle = i % 2 ? theme.starCore[0] : theme.starCore[1];
      ctx.globalAlpha = 0.35 + 0.65 * intensity;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  _drawFairy(lit, frontLocal, time) {
    const { ctx, X, Y0, S } = this;
    const theme = this.theme;
    const warm = hexToRgb(theme.fairyWarm);
    const cool = hexToRgb(theme.fairyCool);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.geo.fairy) {
      let a = (p.front ? 1 : 0.32) * lit * (0.4 + 0.6 * Math.pow(Math.sin(time * 1.7 + p.phase), 2));
      if (frontLocal != null) {
        a *= sm((p.y - frontLocal) / 46);
      }
      if (a <= 0.02) continue;
      const x = X + p.x * S;
      const y = Y0 + p.y * S;
      const r = p.size * S * (0.85 + 0.45 * Math.sin(time * 2.3 + p.phase));
      ctx.globalAlpha = Math.min(1, a * 1.2);
      ctx.fillStyle = p.warm ? theme.fairyWarm : theme.fairyCool;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.fill();
      if (p.front && a > 0.35) {
        const g = ctx.createRadialGradient(x, y, 0, x, y, r * 5.5);
        g.addColorStop(0, `rgba(${theme.starGlow[0]},${theme.starGlow[1]},${theme.starGlow[2]},${0.3 * a})`);
        g.addColorStop(1, `rgba(${theme.starGlow[0]},${theme.starGlow[1]},${theme.starGlow[2]},0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r * 5.5, 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  _drawOrnaments(now, litFull, frontLocal, time) {
    const { ctx, X, Y0, S } = this;
    const layout = [];
    const factor = this._sizeFactor || 1;

    for (const o of this.drawList) {
      const age = now - o.born;
      if (age < 0) continue;
      const appear = sm(age / 620);
      if (appear <= 0.01) continue;

      const sway = this.reducedMotion ? 0 : Math.sin(time * 0.8 + o.phase) * 0.9;
      const sx = X + (o.x + sway) * S;
      const sy = Y0 + o.y * S;
      const depth = clamp((o.z + 180) / 360, 0.42, 1);
      const rs = o.r * S * (0.55 + 0.45 * appear);

      let lit = litFull ? 1 : 0;
      if (frontLocal != null) lit = sm((o.y - frontLocal) / 58);
      lit = clamp(lit);

      if (lit > 0.001) {
        const sprite = this.sprites.lit[`${o.color}:${o.shape}`];
        const size = 128 * (o.r / 20) * S * (0.55 + 0.45 * appear);
        ctx.globalAlpha = lit * (0.72 + 0.28 * depth) * appear;
        ctx.drawImage(sprite, sx - size / 2, sy - size / 2, size, size);
        // 亮态再叠一层加法光，让挂饰从针叶里跳出来
        if (lit > 0.06) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = lit * 0.2 * (0.65 + 0.35 * depth) * appear;
          ctx.drawImage(sprite, sx - size / 2, sy - size / 2, size, size);
          ctx.restore();
        }
      }
      if (lit < 0.999) {
        const sprite = this.sprites.dark[`${o.color}:${o.shape}`];
        ctx.globalAlpha = (1 - lit) * (0.62 + 0.28 * depth) * appear;
        const size = 128 * (o.r / 20) * S * (0.55 + 0.45 * appear);
        ctx.drawImage(sprite, sx - size / 2, sy - size / 2, size, size);
      }
      ctx.globalAlpha = 1;

      // 刚点亮时爆一下
      if (lit > 0.5 && !o._wasLit) {
        o._wasLit = true;
        o._litAt = now;
      }
      if (o._litAt && now - o._litAt < 700) {
        const p = (now - o._litAt) / 700;
        const rr = rs * (1 + p * 2.4);
        ctx.strokeStyle = `rgba(255,238,196,${(1 - p) * 0.5})`;
        ctx.lineWidth = Math.max(0.4, 1.1 * S * (1 - p));
        ctx.beginPath();
        ctx.arc(sx, sy, rr, 0, TAU);
        ctx.stroke();
      }

      // 点击 / 联动高亮
      const flashUntil = this.flashes.get(o.id);
      if (flashUntil && flashUntil > now) {
        const p = 1 - (flashUntil - now) / 1700;
        const rr = rs * (1.15 + p * 2.6);
        ctx.strokeStyle = `rgba(255,242,206,${(1 - p) * 0.85})`;
        ctx.lineWidth = Math.max(0.5, 1.4 * S * (1 - p));
        ctx.beginPath();
        ctx.arc(sx, sy, rr, 0, TAU);
        ctx.stroke();
        const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, rs * 3);
        g.addColorStop(0, `rgba(255,240,198,${(1 - p) * 0.28})`);
        g.addColorStop(1, 'rgba(255,240,198,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(sx, sy, rs * 3, 0, TAU);
        ctx.fill();
      } else if (flashUntil) {
        this.flashes.delete(o.id);
      }

      layout.push({ id: o.id, sx, sy, rs });
    }

    this._layout = layout;
    this._litFlags = null;
  }

  _drawFlying(now, time) {
    const { ctx } = this;
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const f = this.flying[i];
      const raw = clamp((now - f.start) / f.duration);
      const e = 1 - Math.pow(1 - raw, 3);
      const target = this.getSlotPoint(f.entry.slot);
      if (!target) {
        this.flying.splice(i, 1);
        continue;
      }
      const x = lerp(f.from.x, target.x, e);
      const y = lerp(f.from.y, target.y, e) - Math.sin(raw * Math.PI) * 46;
      const scale = lerp(1.9, 1, e);
      const r = f.entry.r * this.S * scale;
      const sprite = this.sprites.dark[`${f.entry.color}:${f.entry.shape}`];
      const size = 128 * (r / (20 * this.S)) * this.S * 1.1;
      ctx.globalAlpha = 0.95;
      ctx.drawImage(sprite, x - size / 2, y - size / 2, size, size);
      if (raw > 0.2) {
        const g = ctx.createRadialGradient(x, y, 0, x, y, r * 3);
        g.addColorStop(0, 'rgba(255,235,190,.24)');
        g.addColorStop(1, 'rgba(255,235,190,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r * 3, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      if (raw >= 1) {
        this.flying.splice(i, 1);
        this.ornaments.push(f.entry);
        this.drawList = this.ornaments.slice().sort((a, b) => a.z - b.z);
        this._flash(f.entry.id);
        this.pulseAt = now;
        f.resolve();
      }
    }
  }

  _drawBursts(now) {
    const { ctx, X, Y0, S } = this;
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      const p = (now - b.start) / 1900;
      if (p < 0) continue;
      if (p >= 1) {
        this.bursts.splice(i, 1);
        continue;
      }
      const x = X;
      const y = Y0 + (STAR_Y - 10) * S;
      const rr = lerp(26, 430, Math.pow(p, 0.72)) * S;
      const fade = Math.pow(1 - p, 1.6);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = `rgba(255,232,176,${fade * 0.16})`;
      ctx.lineWidth = Math.max(0.5, fade * 2.2 * S);
      ctx.beginPath();
      ctx.arc(x, y, rr, 0, TAU);
      ctx.stroke();
      if (p < 0.6) {
        ctx.strokeStyle = `rgba(214,235,255,${(0.6 - p) * 0.14})`;
        ctx.beginPath();
        ctx.arc(x, y, rr * 0.82, 0, TAU);
        ctx.stroke();
      }
      // 星屑
      for (let k = 0; k < 18; k++) {
        const a = (k / 18) * TAU + i;
        const d = rr * (0.7 + ((k * 37) % 23) / 100);
        ctx.fillStyle = `rgba(255,244,214,${fade * 0.5})`;
        const dot = 1 + ((k * 13) % 5) * 0.4;
        ctx.fillRect(x + Math.cos(a) * d, y + Math.sin(a) * d, dot, dot);
      }
      ctx.restore();
    }
  }

  _drawSnow(time, lit) {
    const { ctx, W, H } = this;
    const theme = this.theme;
    for (const s of this.snow) {
      const y = ((s.y + time * (10 + s.d * 26) * s.v) % (H + 60)) - 30;
      const x = s.x + Math.sin(time * 0.32 + s.p) * (7 + s.d * 16);
      const edge = clamp(y / 80) * clamp((H - y) / 100);
      const alpha = (0.1 + s.d * 0.36) * edge;
      if (alpha <= 0.01) continue;
      const r = 0.45 + s.d * 1.7;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = lit > 0.5 && s.d > 0.62 ? theme.snowWarm : theme.snowCool;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
