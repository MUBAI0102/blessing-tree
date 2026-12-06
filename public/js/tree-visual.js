/**
 * tree-visual.js — 圣诞树的视觉底层（Canvas 2D，零依赖）
 *
 * 只负责「环境」：夜空 / 极光 / 雪山冰湖 / 雪花 / 烟花 / 发光精灵缓存。
 * 树体粒子、挂饰、丝带、揭幕动画仍由 tree.js 负责。
 *
 * 所有对外接口都只吃 css 像素 + 主题色，方便 tree.js 在不同视口复用。
 */

export const TAU = Math.PI * 2;
export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const smooth = (v) => {
  v = clamp(v);
  return v * v * (3 - 2 * v);
};
export const smoother = (v) => {
  v = clamp(v);
  return v * v * v * (v * (v * 6 - 15) + 10);
};
export const lerp = (a, b, t) => a + (b - a) * t;
export const frac = (v) => v - Math.floor(v);

/* ------------------------------------------------------------------ *
 * 基础工具
 * ------------------------------------------------------------------ */

export function hexToRgb(hex) {
  const h = String(hex).replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgba(r, g, b, a) {
  const al = Math.max(0, Math.min(1, a));
  return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${al.toFixed(3)})`;
}

export function colorA(rgb, a) {
  return rgba(rgb[0], rgb[1], rgb[2], a);
}

export function rgbCss(rgb) {
  return `rgb(${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])})`;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(input) {
  const str = String(input == null ? 'xmas' : input);
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

/* ------------------------------------------------------------------ *
 * 精灵缓存：发光点 / 六角雪花
 * ------------------------------------------------------------------ */

/** 柔和的圆形光斑（设备 2x，drawImage 目标尺寸用 css） */
export function buildGlowSprite(rgb, size = 64) {
  const S = 2;
  const cv = makeCanvas(size * S, size * S);
  const c = cv.getContext('2d');
  c.scale(S, S);
  const r = size / 2;
  const g = c.createRadialGradient(r, r, 0, r, r, r);
  g.addColorStop(0, rgba(rgb[0], rgb[1], rgb[2], 0.95));
  g.addColorStop(0.22, rgba(rgb[0], rgb[1], rgb[2], 0.5));
  g.addColorStop(0.55, rgba(rgb[0], rgb[1], rgb[2], 0.14));
  g.addColorStop(1, rgba(rgb[0], rgb[1], rgb[2], 0));
  c.fillStyle = g;
  c.fillRect(0, 0, size, size);
  cv.__size = size;
  return cv;
}

/** 六角雪花（带分叉，白色 + 主题色描边） */
export function buildSnowflakeSprite(size, tint) {
  const S = 2;
  const cv = makeCanvas(size * S, size * S);
  const c = cv.getContext('2d');
  c.scale(S, S);
  c.translate(size / 2, size / 2);
  const r = size * 0.42;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.shadowColor = rgba(tint[0], tint[1], tint[2], 0.9);
  c.shadowBlur = size * 0.14;

  for (let i = 0; i < 6; i++) {
    const a = (i * TAU) / 6;
    const ca = Math.cos(a);
    const sa = Math.sin(a);

    c.strokeStyle = rgba(tint[0], tint[1], tint[2], 0.96);
    c.lineWidth = Math.max(1, size * 0.036);
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(ca * r, sa * r);
    c.stroke();

    for (const [f, len] of [
      [0.52, 0.33],
      [0.76, 0.23],
    ]) {
      const bx = ca * r * f;
      const by = sa * r * f;
      for (const side of [-0.72, 0.72]) {
        const ba = a + side;
        c.lineWidth = Math.max(0.7, size * 0.024);
        c.beginPath();
        c.moveTo(bx, by);
        c.lineTo(bx + Math.cos(ba) * r * len, by + Math.sin(ba) * r * len);
        c.stroke();
      }
    }
    c.fillStyle = rgba(255, 255, 255, 0.92);
    c.beginPath();
    c.arc(ca * r, sa * r, Math.max(0.8, size * 0.035), 0, TAU);
    c.fill();
  }

  c.fillStyle = 'rgba(255,255,255,.95)';
  c.beginPath();
  c.arc(0, 0, Math.max(1, size * 0.055), 0, TAU);
  c.fill();
  c.shadowBlur = 0;
  return cv;
}

/* ------------------------------------------------------------------ *
 * 背景：夜空 + 月亮 + 雪山 + 冰湖 + 极光
 * ------------------------------------------------------------------ */

export class Backdrop {
  constructor(theme, seed) {
    this.theme = theme;
    this.seed = (seed >>> 0) || 1;
    this.bg = null;
    this.aurora = [];
    this.auroraFlip = null;
    this.auroraH = 0;
    this.horizon = 0;
    this.W = 0;
    this.H = 0;
    // 极光 + 湖面倒影先画到半分辨率图层，再一次性叠到主画布：
    // 软件渲染 / 移动端都能省掉大量大图混合的填充率。
    this.layer = null;
    this.layerCtx = null;
    this.layerScale = 0.5;
  }

  /**
   * @param {number} W css 宽
   * @param {number} H css 高
   * @param {number} dpr
   * @param {{compact:boolean, horizon:number}} opts
   */
  build(W, H, dpr, opts) {
    const { compact, horizon } = opts;
    this.W = W;
    this.H = H;
    this.horizon = horizon;
    this.dpr = dpr;
    const theme = this.theme;

    const rng = mulberry32((this.seed ^ 0x51ed270b) >>> 0);
    const between = (a, b) => a + rng() * (b - a);
    const take = (arr) => arr[Math.floor(rng() * arr.length) % arr.length];

    const cv = makeCanvas(W * dpr, H * dpr);
    const c = cv.getContext('2d');
    c.scale(dpr, dpr);

    /* --- 夜空 --- */
    const sky = c.createLinearGradient(0, 0, 0, horizon + 2);
    sky.addColorStop(0, theme.sky[0]);
    sky.addColorStop(0.5, theme.sky[1]);
    sky.addColorStop(1, theme.sky[2]);
    c.fillStyle = sky;
    c.fillRect(0, 0, W, horizon + 2);

    // 银河 / 冷雾
    const wash = (x, y, rx, ry, rgb, a) => {
      c.save();
      c.translate(x, y);
      c.scale(rx, ry);
      const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, rgba(rgb[0], rgb[1], rgb[2], a));
      g.addColorStop(0.5, rgba(rgb[0], rgb[1], rgb[2], a * 0.42));
      g.addColorStop(1, rgba(rgb[0], rgb[1], rgb[2], 0));
      c.fillStyle = g;
      c.fillRect(-1, -1, 2, 2);
      c.restore();
    };
    const washR = Math.max(W, H) * 1.1;
    wash(W * 0.46, horizon * 0.16, washR, washR * 0.62, theme.wash, 0.08);
    wash(W * 0.86, horizon * 0.58, washR * 0.72, washR * 0.5, theme.wash, 0.06);
    wash(W * 0.12, horizon * 0.7, washR * 0.6, washR * 0.42, theme.lakeGlow, 0.05);

    /* --- 星星 --- */
    const starCount = compact ? 280 : 460;
    for (let i = 0; i < starCount; i++) {
      const x = rng() * W;
      const y = Math.pow(rng(), 0.78) * horizon * 1.02;
      const r = 0.35 + Math.pow(rng(), 2.2) * 1.5;
      const a = 0.06 + rng() * 0.5;
      const tint = rng() < 0.12 ? theme.ambientWarm || theme.starGlow : theme.starGlow;
      c.fillStyle = rgba(tint[0], tint[1], tint[2], a);
      c.fillRect(x, y, r, r);
    }
    // 少量亮星 + 星芒
    const brightStars = compact ? 26 : 40;
    for (let i = 0; i < brightStars; i++) {
      const x = rng() * W;
      const y = Math.pow(rng(), 0.9) * horizon * 0.94;
      const r = between(1.2, 2.8);
      const tint = rng() < 0.3 ? theme.ambientWarm || theme.starGlow : theme.starGlow;
      wash(x, y, r * 5, r * 5, tint, 0.3);
      c.fillStyle = rgba(255, 255, 255, 0.7);
      c.fillRect(x - r * 0.35, y - r * 0.35, r * 0.7, r * 0.7);
      if (rng() < 0.5) {
        c.strokeStyle = rgba(tint[0], tint[1], tint[2], 0.32);
        c.lineWidth = 0.7;
        c.beginPath();
        c.moveTo(x - r * 3, y);
        c.lineTo(x + r * 3, y);
        c.moveTo(x, y - r * 3);
        c.lineTo(x, y + r * 3);
        c.stroke();
      }
    }

    /* --- 月亮（暖色，小光晕） --- */
    const moonX = W * (theme.moonPos[0] || 0.24);
    const moonY = horizon * (theme.moonPos[1] || 0.55);
    const moonR = (compact ? 9 : 15) * (theme.moonSize || 1);
    wash(moonX, moonY, moonR * 9, moonR * 9, theme.moon, 0.1);
    wash(moonX, moonY, moonR * 3.2, moonR * 3.2, theme.moon, 0.16);
    {
      const mg = c.createRadialGradient(
        moonX - moonR * 0.3,
        moonY - moonR * 0.35,
        moonR * 0.1,
        moonX,
        moonY,
        moonR
      );
      mg.addColorStop(0, rgba(255, 255, 250, 0.98));
      mg.addColorStop(0.6, rgba(theme.moon[0], theme.moon[1], theme.moon[2], 0.94));
      mg.addColorStop(1, rgba(theme.moon[0] * 0.8, theme.moon[1] * 0.78, theme.moon[2] * 0.7, 0.55));
      c.fillStyle = mg;
      c.beginPath();
      c.arc(moonX, moonY, moonR, 0, TAU);
      c.fill();
      c.fillStyle = rgba(theme.moon[0] * 0.72, theme.moon[1] * 0.68, theme.moon[2] * 0.6, 0.2);
      c.beginPath();
      c.arc(moonX + moonR * 0.34, moonY + moonR * 0.18, moonR * 0.22, 0, TAU);
      c.arc(moonX - moonR * 0.3, moonY + moonR * 0.36, moonR * 0.15, 0, TAU);
      c.fill();
    }

    /* --- 雪山剪影（两层，峰少而大，带雪顶） --- */
    const ridge = (baseY, hgt, fill, snow, snowAlpha, nPeaks) => {
      const list = [];
      const startX = -W * 0.06;
      const spanX = W * 1.12;
      for (let i = 0; i < nPeaks; i++) {
        const u = (i + 0.5) / nPeaks;
        const px = startX + spanX * u + (rng() - 0.5) * (spanX / nPeaks) * 0.46;
        const h = hgt * (0.22 + Math.pow(rng(), 1.5) * 0.85);
        const halfW = (spanX / nPeaks) * (0.6 + rng() * 0.55);
        list.push({ px, h, halfW, topY: baseY - h });
      }
      c.beginPath();
      c.moveTo(-W * 0.1, baseY + 2);
      let cursorX = -W * 0.1;
      for (const p of list) {
        const leftX = p.px - p.halfW;
        const rightX = p.px + p.halfW;
        if (leftX > cursorX) {
          c.lineTo(leftX, baseY - hgt * 0.2);
          cursorX = leftX;
        }
        c.lineTo(p.px - p.halfW * 0.4, baseY - p.h * 0.32);
        c.lineTo(p.px - p.halfW * 0.17, baseY - p.h * 0.68);
        c.lineTo(p.px, p.topY);
        c.lineTo(p.px + p.halfW * 0.13, baseY - p.h * 0.6);
        c.lineTo(p.px + p.halfW * 0.36, baseY - p.h * 0.28);
        c.lineTo(rightX, baseY - hgt * 0.04);
        cursorX = rightX;
      }
      c.lineTo(W * 1.1, baseY + 2);
      c.closePath();
      const mg = c.createLinearGradient(0, baseY - hgt, 0, baseY);
      mg.addColorStop(0, fill);
      mg.addColorStop(1, rgba(theme.vignette[0], theme.vignette[1], theme.vignette[2], 0.9));
      c.fillStyle = mg;
      c.fill();

      // 雪顶
      if (snow) {
        for (const p of list) {
          if (rng() > 0.88) continue;
          const top = p.topY;
          const capH = p.h * (0.26 + rng() * 0.18);
          c.beginPath();
          c.moveTo(p.px, top);
          c.lineTo(p.px + p.halfW * 0.32, top + capH * 0.78);
          c.lineTo(p.px + p.halfW * 0.14, top + capH * 0.5);
          c.lineTo(p.px + p.halfW * 0.05, top + capH);
          c.lineTo(p.px - p.halfW * 0.08, top + capH * 0.52);
          c.lineTo(p.px - p.halfW * 0.26, top + capH * 0.72);
          c.closePath();
          const sg = c.createLinearGradient(0, top, 0, top + capH);
          sg.addColorStop(0, rgba(snow[0], snow[1], snow[2], snowAlpha));
          sg.addColorStop(0.55, rgba(snow[0], snow[1], snow[2], snowAlpha * 0.42));
          sg.addColorStop(1, rgba(snow[0], snow[1], snow[2], 0));
          c.fillStyle = sg;
          c.fill();
          // 左棱亮线
          c.strokeStyle = rgba(snow[0], snow[1], snow[2], snowAlpha * 0.7);
          c.lineWidth = 0.9;
          c.beginPath();
          c.moveTo(p.px, top);
          c.lineTo(p.px - p.halfW * 0.22, baseY - p.h * 0.5);
          c.stroke();
        }
      }
      return list;
    };

    const farPeaks = ridge(
      horizon + 1,
      compact ? H * 0.135 : H * 0.155,
      theme.ridgeFar,
      theme.ridgeSnow,
      0.32,
      compact ? 6 : 9
    );
    ridge(horizon + 2, compact ? H * 0.078 : H * 0.09, theme.ridgeNear, theme.ridgeSnow, 0.14, compact ? 5 : 7);

    /* --- 冰湖 --- */
    const lake = c.createLinearGradient(0, horizon, 0, H);
    lake.addColorStop(0, theme.lakeTop);
    lake.addColorStop(0.34, theme.lakeTop);
    lake.addColorStop(1, theme.lakeLow);
    c.fillStyle = lake;
    c.fillRect(0, horizon, W, H - horizon + 1);

    // 湖面极光倒影底光
    wash(W * 0.5, horizon + (H - horizon) * 0.28, W * 0.72, (H - horizon) * 0.36, theme.lakeGlow, 0.16);
    wash(W * 0.16, horizon + (H - horizon) * 0.4, W * 0.42, (H - horizon) * 0.3, theme.aurora[0].top, 0.06);

    // 山脉倒影
    c.save();
    c.beginPath();
    c.rect(0, horizon, W, H - horizon);
    c.clip();
    c.globalAlpha = 0.3;
    c.translate(0, horizon * 2);
    c.scale(1, -0.46);
    c.fillStyle = theme.ridgeFar;
    c.beginPath();
    c.moveTo(-W * 0.1, horizon + 2);
    for (const p of farPeaks) {
      c.lineTo(p.px - p.halfW, horizon - H * 0.004);
      c.lineTo(p.px, p.topY);
      c.lineTo(p.px + p.halfW, horizon - H * 0.003);
    }
    c.lineTo(W * 1.1, horizon + 2);
    c.closePath();
    c.fill();
    c.restore();

    // 极光在湖面上的柔和倒影：椭圆 wash，避免整屏横条
    wash(W * 0.5, horizon + (H - horizon) * 0.1, W * 0.8, (H - horizon) * 0.24, theme.lakeGlow, 0.13);
    wash(W * 0.22, horizon + (H - horizon) * 0.06, W * 0.46, (H - horizon) * 0.14, theme.aurora[0].top, 0.1);
    wash(
      W * 0.82,
      horizon + (H - horizon) * 0.08,
      W * 0.44,
      (H - horizon) * 0.13,
      theme.aurora[2] ? theme.aurora[2].top : theme.aurora[0].top,
      0.045
    );

    // 底部：冰湖上的雪坡 + 亮带（让手机竖屏下半部分不空）
    const snowBank = c.createLinearGradient(0, H * 0.86, 0, H);
    snowBank.addColorStop(0, rgba(theme.ridgeSnow[0], theme.ridgeSnow[1], theme.ridgeSnow[2], 0));
    snowBank.addColorStop(0.6, rgba(theme.ridgeSnow[0], theme.ridgeSnow[1], theme.ridgeSnow[2], 0.05));
    snowBank.addColorStop(1, rgba(theme.ridgeSnow[0], theme.ridgeSnow[1], theme.ridgeSnow[2], 0.1));
    c.fillStyle = snowBank;
    c.fillRect(0, H * 0.86, W, H * 0.14);

    // 湖面横向微光 / 冰裂纹
    const streakN = compact ? 90 : 150;
    for (let i = 0; i < streakN; i++) {
      const y = horizon + Math.pow(rng(), 1.5) * (H - horizon);
      const xx = rng() * W;
      const w = between(6, W * 0.2);
      const a = 0.015 + rng() * 0.05;
      c.fillStyle = rgba(theme.ridgeSnow[0], theme.ridgeSnow[1], theme.ridgeSnow[2], a);
      c.fillRect(xx, y, w, 0.7 + rng() * 0.8);
    }
    // 水平线附近亮线
    c.fillStyle = rgba(theme.ridgeSnow[0], theme.ridgeSnow[1], theme.ridgeSnow[2], 0.16);
    c.fillRect(0, horizon - 0.5, W, 1.1);

    /* --- 前景暗角 / 底部压暗，保证文字可读 --- */
    const vg = c.createRadialGradient(W * 0.5, H * 0.42, 0, W * 0.5, H * 0.42, Math.max(W, H) * 0.78);
    vg.addColorStop(0, rgba(theme.vignette[0], theme.vignette[1], theme.vignette[2], 0));
    vg.addColorStop(0.62, rgba(theme.vignette[0], theme.vignette[1], theme.vignette[2], 0.12));
    vg.addColorStop(1, rgba(theme.vignette[0], theme.vignette[1], theme.vignette[2], 0.6));
    c.fillStyle = vg;
    c.fillRect(0, 0, W, H);

    const bottom = c.createLinearGradient(0, H * 0.62, 0, H);
    bottom.addColorStop(0, rgba(theme.vignette[0], theme.vignette[1], theme.vignette[2], 0));
    bottom.addColorStop(1, rgba(theme.vignette[0], theme.vignette[1], theme.vignette[2], 0.5));
    c.fillStyle = bottom;
    c.fillRect(0, H * 0.62, W, H * 0.38);

    this.bg = cv;
    this._ensureLayer(W, H);

    /* --- 极光贴图（2~3 条，动画时缓慢漂移） --- */
    this._buildAurora(W, H, dpr, compact, rng);
  }

  _ensureLayer(W, H) {
    const s = this.layerScale;
    const lw = Math.max(2, Math.ceil(W * s));
    const lh = Math.max(2, Math.ceil(H * s));
    if (!this.layer || this.layer.width !== lw || this.layer.height !== lh) {
      this.layer = makeCanvas(lw, lh);
      this.layerCtx = this.layer.getContext('2d');
    }
  }

  _buildAurora(W, H, dpr, compact, rng) {
    const theme = this.theme;
    const aH = Math.round(H * 0.6);
    this.auroraH = aH;
    const list = [];
    const bands = theme.aurora;

    for (let k = 0; k < bands.length; k++) {
      const band = bands[k];
      // 内容比屏幕宽，左右留出漂移余量，避免贴图边缘露馅
      const slack = Math.round(W * 0.18);
      const CW = W + slack;
      const cv = makeCanvas(CW * dpr, aH * dpr);
      const c = cv.getContext('2d');
      c.scale(dpr, dpr);
      c.globalCompositeOperation = 'lighter';
      const ph1 = rng() * TAU;
      const ph2 = rng() * TAU;
      const ph3 = rng() * TAU;
      const ph4 = rng() * TAU;
      const isAccent = k === bands.length - 1;
      const baseY = aH * (isAccent ? 0.06 : 0.17 + k * 0.1);
      const amp = aH * (isAccent ? 0.04 : 0.075 - k * 0.012);
      const strength = (compact ? 1 : 0.95) * (isAccent ? 0.7 : 1);

      const rowY = (u) =>
        baseY +
        Math.sin(u * 4.6 + ph1) * amp +
        Math.sin(u * 11.3 + ph2) * amp * 0.36 +
        Math.sin(u * 21.7 + ph4) * amp * 0.13;
      const colH = (u) =>
        aH *
        (0.44 - k * 0.055) *
        (0.6 +
          0.5 * (0.5 + 0.5 * Math.sin(u * 7.3 + ph3)) +
          0.16 * Math.sin(u * 19 + ph1));

      // 1) 宽而柔的整体光幕
      for (let x = 0; x <= CW; x += 6) {
        const u = x / CW;
        const y = rowY(u);
        const h = colH(u);
        const a0 = 0.085 * strength * (0.55 + 0.45 * Math.sin(u * 5.1 + ph2));
        if (a0 < 0.012) continue;
        const g = c.createLinearGradient(0, y - 12, 0, y + h);
        const k0 = 12 / (h + 12);
        g.addColorStop(0, colorA(band.top, 0));
        g.addColorStop(k0, colorA(band.top, a0));
        g.addColorStop(k0 + 0.24, colorA(band.mid, a0 * 0.62));
        g.addColorStop(1, colorA(band.mid, 0));
        c.fillStyle = g;
        c.fillRect(x, y - 12, 6.8, h + 12);
      }

      // 2) 一列列带噪声的光柱（极光 curtain 纹理）
      const step = 2;
      for (let x = 0; x <= CW; x += step) {
        const u = x / CW;
        const y = rowY(u);
        const h = colH(u);
        const noise =
          0.5 + 0.5 * Math.sin(u * 61.7 + ph2 * 3) * Math.sin(u * 16.1 + ph3);
        const a0 =
          0.34 * strength * (0.24 + 0.76 * noise) * (0.72 + 0.28 * Math.sin(u * 9.1 + ph1));
        if (a0 < 0.012) continue;
        const g = c.createLinearGradient(0, y - 10, 0, y + h);
        const k1 = 10 / (h + 10);
        g.addColorStop(0, colorA(band.top, 0));
        g.addColorStop(k1, colorA(band.top, a0));
        g.addColorStop(k1 + 0.1, colorA(band.mid, a0 * 0.82));
        g.addColorStop(k1 + 0.42, colorA(band.mid, a0 * 0.34));
        g.addColorStop(1, colorA(band.mid, 0));
        c.fillStyle = g;
        c.fillRect(x, y - 10, step + 0.6, h + 10);
      }

      // 3) 明亮的顶缘（curtain 的亮边，模糊后仍是清楚的弧线）
      for (let x = 0; x < CW; x += 2) {
        const u = x / CW;
        const edge = 0.5 + 0.5 * Math.sin(u * 23 + ph3);
        if (edge < 0.3) continue;
        const y = rowY(u);
        const ea = 0.42 * strength * (edge - 0.3) * (0.7 + 0.3 * Math.sin(u * 7.7 + ph2));
        const eg = c.createLinearGradient(0, y - 7, 0, y + 6);
        eg.addColorStop(0, colorA(band.top, 0));
        eg.addColorStop(0.42, colorA(band.top, ea));
        eg.addColorStop(1, colorA(band.top, 0));
        c.fillStyle = eg;
        c.fillRect(x, y - 7, 2.4, 13);
      }

      // 4) 光柱
      const beamN = compact ? 12 : 18;
      for (let i = 0; i < beamN; i++) {
        const bx = rng() * CW;
        const bw = 2 + rng() * (compact ? 18 : 30);
        const u = bx / CW;
        const by = rowY(u) - aH * 0.01;
        const bh = colH(u) * (0.7 + rng() * 0.5);
        const ba = (0.035 + rng() * 0.09) * strength;
        const g = c.createLinearGradient(0, by, 0, by + bh);
        g.addColorStop(0, colorA(band.top, ba));
        g.addColorStop(0.45, colorA(band.mid, ba * 0.5));
        g.addColorStop(1, colorA(band.mid, 0));
        c.fillStyle = g;
        c.fillRect(bx, by, bw, bh);
      }

      // 左右留出空白边再模糊，避免贴图边缘出现硬切线
      const pad = Math.round(W * 0.16);
      const texW = Math.round(CW + pad * 2);
      const finalCv = makeCanvas(texW * dpr, aH * dpr);
      const fc = finalCv.getContext('2d');
      fc.scale(dpr, dpr);
      try {
        fc.filter = 'blur(2.6px)';
      } catch (err) {
        /* 老浏览器不支持 filter，退化也无妨 */
      }
      fc.drawImage(cv, pad, 0, CW, aH);
      fc.filter = 'none';

      list.push({
        canvas: finalCv,
        w: texW,
        pad,
        h: aH,
        ph: rng() * TAU,
        spd: 0.045 + rng() * 0.05,
        pulse: 0.2 + rng() * 0.25,
        alpha: (isAccent ? 0.55 : 1.0) * (compact ? 1 : 0.96),
      });
    }
    this.aurora = list;
  }

  /** 每帧绘制：静态夜空 + 流动极光 + 湖面倒影（极光走半分辨率图层） */
  draw(ctx, W, H, time, intensity) {
    if (!this.bg) return;
    ctx.drawImage(this.bg, 0, 0, W, H);
    const amt = clamp(intensity);
    if (amt <= 0.004) return;
    const lc = this.layerCtx;
    if (!lc || !this.layer) return;
    const s = this.layerScale;

    // 先把所有极光图层画到半分辨率画布（少 4 倍填充率）
    lc.setTransform(1, 0, 0, 1, 0, 0);
    lc.clearRect(0, 0, this.layer.width, this.layer.height);
    lc.setTransform(s, 0, 0, s, 0, 0);
    lc.globalCompositeOperation = 'lighter';

    for (const a of this.aurora) {
      const dx = Math.sin(time * a.spd * 5.5 + a.ph) * W * 0.025;
      const dy = Math.sin(time * a.spd * 3.2 + a.ph * 1.7) * H * 0.006;
      const sy = 1 + Math.sin(time * a.spd * 4 + a.ph) * 0.025;
      lc.globalAlpha = amt * a.alpha * (0.78 + 0.22 * Math.sin(time * a.pulse * 2.4 + a.ph));
      lc.drawImage(a.canvas, -a.pad - (a.slack || 0) / 2 + dx, dy, a.w, a.h * sy);
    }

    // 上下边缘垂直渐隐：让极光自然溶进夜空，不出现矩形硬边
    lc.globalCompositeOperation = 'destination-out';
    const fade = lc.createLinearGradient(0, 0, 0, H);
    fade.addColorStop(0, 'rgba(0,0,0,0.92)');
    fade.addColorStop(0.05, 'rgba(0,0,0,0)');
    fade.addColorStop(0.42, 'rgba(0,0,0,0)');
    fade.addColorStop(0.6, 'rgba(0,0,0,0.55)');
    fade.addColorStop(0.78, 'rgba(0,0,0,1)');
    lc.fillStyle = fade;
    lc.fillRect(0, 0, W, H);
    lc.globalCompositeOperation = 'lighter';

    // 一次性叠到主画布（只叠上半部分，省填充率）
    lc.setTransform(1, 0, 0, 1, 0, 0);
    lc.globalAlpha = 1;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const sh = Math.ceil(this.layer.height * 0.72);
    ctx.drawImage(this.layer, 0, 0, this.layer.width, sh, 0, 0, W, H * 0.72);
    ctx.restore();

    // 湖面那层极光倒影（静态背景已烘焙，这里只保留缓慢明暗呼吸）
    const reflPulse = 0.85 + 0.15 * Math.sin(time * 0.4);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const glowR = Math.max(W, H);
    const rg = ctx.createLinearGradient(0, this.horizon, 0, this.horizon + (H - this.horizon) * 0.62);
    rg.addColorStop(0, colorA(this.theme.aurora[0].top, 0.03 * amt * reflPulse));
    rg.addColorStop(0.5, colorA(this.theme.lakeGlow, 0.018 * amt * reflPulse));
    rg.addColorStop(1, colorA(this.theme.lakeGlow, 0));
    ctx.fillStyle = rg;
    ctx.fillRect(0, this.horizon, W, (H - this.horizon) * 0.62);
    void glowR;
    ctx.restore();
  }
}

/* ------------------------------------------------------------------ *
 * 雪花场：远处细雪持续飘落；点亮后一部分大雪花绕着树缓慢环绕
 * ------------------------------------------------------------------ */

export class SnowField {
  constructor(theme, seed) {
    this.theme = theme;
    this.seed = (seed >>> 0) || 7;
    this.small = [];
    this.big = [];
    this.sprites = [];
    this.glow = null;
    this.W = 0;
    this.H = 0;
    this.orbAmt = 0;
    this.cx = 0;
    this.cy = 0;
    this.rx = 100;
    this.ry = 60;
    this.dpr = 1;
  }

  resize(W, H, dpr, opts) {
    const rng = mulberry32((this.seed ^ 0xa53f91) >>> 0);
    this.W = W;
    this.H = H;
    this.dpr = dpr;
    this.cx = opts.cx;
    this.cy = opts.cy;
    this.rx = opts.rx;
    this.ry = opts.ry;
    this.orbAmt = 0;

    const smallN = Math.round((opts.compact ? 120 : 180) * (opts.countScale || 1));
    this.small = Array.from({ length: smallN }, () => ({
      x: rng() * W,
      y: rng() * H,
      r: 0.5 + rng() * 1.4,
      a: 0.2 + rng() * 0.55,
      vy: 8 + rng() * 26,
      sway: 4 + rng() * 16,
      ph: rng() * TAU,
      spd: 0.4 + rng() * 0.9,
    }));

    const bigN = Math.round((opts.compact ? 24 : 32) * (opts.countScale || 1));
    this.big = Array.from({ length: bigN }, () => {
      const z = rng();
      return {
        x: rng() * W,
        y: rng() * H,
        fallX: rng() * W,
        fallY: rng() * H,
        orbX: 0,
        orbY: 0,
        size: (7 + rng() * 15) * (0.65 + z * 0.7),
        rot: rng() * TAU,
        rotSpd: (rng() - 0.5) * 0.6,
        vy: 6 + rng() * 15,
        sway: 8 + rng() * 22,
        ph: rng() * TAU,
        spd: 0.22 + rng() * 0.5,
        a: 0.3 + rng() * 0.5,
        orbit: rng() < 0.6,
        ang: rng() * TAU,
        rOrb: 0.4 + rng() * 0.85,
        z,
        variant: Math.floor(rng() * 3),
      };
    });

    const tint = this.theme.snowTint;
    this.sprites = [
      buildSnowflakeSprite(52, tint),
      buildSnowflakeSprite(52, tint),
      buildSnowflakeSprite(46, tint),
    ];
    this.glow = buildGlowSprite(tint, 96);
  }

  update(time, dt, litAmount) {
    this.orbAmt += (clamp(litAmount) - this.orbAmt) * Math.min(1, dt * 0.9);
    const W = this.W;
    const H = this.H;
    for (const s of this.small) {
      s.y += s.vy * dt;
      s.x += Math.sin(time * s.spd + s.ph) * s.sway * dt;
      if (s.y > H + 6) {
        s.y = -6;
        s.x = Math.random() * W;
      }
      if (s.x < -8) s.x += W + 16;
      if (s.x > W + 8) s.x -= W + 16;
    }
    const o = this.orbAmt;
    for (const b of this.big) {
      b.rot += b.rotSpd * dt;
      b.fallX += Math.sin(time * b.spd + b.ph) * b.sway * dt;
      b.fallY += b.vy * dt;
      if (b.fallY > H + 50) {
        b.fallY = -50;
        b.fallX = Math.random() * W;
      }
      if (b.fallX < -70) b.fallX += W + 140;
      if (b.fallX > W + 70) b.fallX -= W + 140;

      b.ang += dt * (0.12 + b.rOrb * 0.12);
      b.orbX = this.cx + Math.cos(b.ang) * this.rx * b.rOrb;
      b.orbY =
        this.cy + Math.sin(b.ang) * this.ry * b.rOrb + Math.sin(time * 0.7 + b.ph) * (6 + 6 * b.z);
      if (o < 0.02) {
        // 未点亮：只下落
        b.dispX = b.fallX;
        b.dispY = b.fallY;
      } else {
        const blend = b.orbit ? o : o * 0.25;
        b.dispX = lerp(b.fallX, b.orbX, blend);
        b.dispY = lerp(b.fallY, b.orbY, blend);
      }
    }
  }

  draw(ctx, layer, time) {
    if (layer === 'back') {
      for (const b of this.big) {
        if (b.z > 0.52) continue;
        this._flake(ctx, b, 0.75);
      }
      return;
    }

    // 细雪
    if (this.small.length) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const levels = [0, 0, 0];
      void levels;
      const buckets = [[], [], []];
      for (const s of this.small) {
        const lv = s.a > 0.55 ? 2 : s.a > 0.33 ? 1 : 0;
        buckets[lv].push(s);
      }
      for (let lv = 0; lv < 3; lv++) {
        const arr = buckets[lv];
        if (!arr.length) continue;
        ctx.globalAlpha = 0.2 + lv * 0.22;
        ctx.fillStyle = rgbCss(this.theme.snowTint);
        ctx.beginPath();
        for (const s of arr) ctx.rect(s.x, s.y, s.r, s.r);
        ctx.fill();
      }
      ctx.restore();
    }

    // 近景大雪花开在树上/前景
    for (const b of this.big) {
      if (b.z <= 0.52) continue;
      this._flake(ctx, b, 1);
    }

    // 顺手画一两片超大虚化雪花，制造景深
    if (this.glow) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const t = time * 0.05;
      for (let i = 0; i < 2; i++) {
        const x = this.W * (0.12 + 0.76 * ((i + 0.5) / 2)) + Math.sin(t + i * 2) * this.W * 0.04;
        const y = this.H * (0.3 + i * 0.45) + Math.cos(t * 1.3 + i) * this.H * 0.02;
        ctx.globalAlpha = 0.05;
        ctx.drawImage(this.glow, x - 60, y - 60, 120, 120);
      }
      ctx.restore();
    }
  }

  _flake(ctx, b, mul) {
    const spr = this.sprites[b.variant % this.sprites.length];
    const size = b.size * (0.7 + b.z * 0.5);
    // 靠近树 / hero 文案的地方降低存在感，整体更轻盈
    const dx = b.dispX - this.cx;
    const dy = b.dispY - this.cy;
    const distT = Math.sqrt(dx * dx + dy * dy) / Math.max(1, this.rx);
    let fade = 1;
    if (distT < 0.62) fade = 0.42 + 0.58 * (distT / 0.62);
    if (b.dispY > this.H * 0.64) fade *= 0.55;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.translate(b.dispX, b.dispY);
    // 近景雪花带一点虚化光晕
    if (b.z > 0.7) {
      ctx.globalAlpha = clamp(b.a * mul * 0.22 * fade);
      const g = b.size * 1.9;
      ctx.drawImage(this.glow, -g / 2, -g / 2, g, g);
    }
    ctx.rotate(b.rot);
    ctx.globalAlpha = clamp(b.a * mul * (0.8 + 0.2 * this.orbAmt) * fade);
    ctx.drawImage(spr, -size / 2, -size / 2, size, size);
    ctx.restore();
  }
}

/* ------------------------------------------------------------------ *
 * 烟花：点亮到达树顶时放的几发
 * ------------------------------------------------------------------ */

export class Fireworks {
  constructor() {
    this.sparks = [];
    this.flashes = [];
    this.rings = [];
  }

  get empty() {
    return !this.sparks.length && !this.flashes.length && !this.rings.length;
  }

  burst(x, y, opts = {}) {
    const {
      count = 64,
      power = 1,
      life = 1.5,
      colors = null,
      spread = TAU,
      angle = 0,
    } = opts;
    const cols =
      colors ||
      [
        [255, 240, 205],
        [255, 255, 255],
        [186, 220, 255],
        [255, 206, 168],
        [168, 255, 214],
        [255, 178, 214],
      ];
    for (let i = 0; i < count; i++) {
      const a = angle + (Math.random() - 0.5) * spread;
      const sp = (14 + Math.pow(Math.random(), 1.7) * 150) * power;
      this.sparks.push({
        x,
        y,
        px: x,
        py: y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 0,
        max: life * (0.55 + Math.random() * 0.7),
        size: 0.8 + Math.random() * 2.1,
        col: cols[(Math.random() * cols.length) | 0],
      });
    }
    this.flashes.push({ x, y, life: 0, max: 0.45, size: 18 * power + 8 });
    this.rings.push({ x, y, life: 0, max: 0.65, size: 4 * power });
  }

  update(dt) {
    const drag = Math.pow(0.12, dt);
    for (const s of this.sparks) {
      s.life += dt;
      s.px = s.x;
      s.py = s.y;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 68 * dt;
      s.vx *= drag;
      s.vy *= drag;
    }
    this.sparks = this.sparks.filter((s) => s.life < s.max);
    for (const f of this.flashes) f.life += dt;
    this.flashes = this.flashes.filter((f) => f.life < f.max);
    for (const r of this.rings) r.life += dt;
    this.rings = this.rings.filter((r) => r.life < r.max);
  }

  draw(ctx) {
    if (this.empty) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (const f of this.flashes) {
      const p = 1 - f.life / f.max;
      const r = f.size * (1 + (1 - p) * 1.4);
      const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
      g.addColorStop(0, rgba(255, 255, 255, 0.5 * p));
      g.addColorStop(0.4, rgba(255, 246, 220, 0.2 * p));
      g.addColorStop(1, 'rgba(255,240,210,0)');
      ctx.fillStyle = g;
      ctx.fillRect(f.x - r, f.y - r, r * 2, r * 2);
    }

    for (const r of this.rings) {
      const p = r.life / r.max;
      const rr = r.size + p * 90;
      ctx.globalAlpha = (1 - p) * 0.5;
      ctx.strokeStyle = 'rgba(255,248,226,1)';
      ctx.lineWidth = 1.6 * (1 - p) + 0.3;
      ctx.beginPath();
      ctx.arc(r.x, r.y, rr, 0, TAU);
      ctx.stroke();
    }

    // 火花分组批量绘制
    const groups = new Map();
    for (const s of this.sparks) {
      const f = 1 - s.life / s.max;
      const lv = f > 0.66 ? 2 : f > 0.33 ? 1 : 0;
      const key = `${s.col[0]},${s.col[1]},${s.col[2]}|${lv}`;
      let arr = groups.get(key);
      if (!arr) {
        arr = [];
        groups.set(key, arr);
      }
      arr.push(s);
    }
    for (const [key, arr] of groups) {
      const [rgbStr, lvStr] = key.split('|');
      const lv = Number(lvStr);
      ctx.globalAlpha = 0.35 + lv * 0.28;
      ctx.strokeStyle = `rgb(${rgbStr})`;
      ctx.lineWidth = 1.1 + lv * 0.7;
      ctx.beginPath();
      for (const s of arr) {
        ctx.moveTo(s.px, s.py);
        ctx.lineTo(s.x, s.y);
      }
      ctx.stroke();
      ctx.fillStyle = `rgb(${rgbStr})`;
      ctx.beginPath();
      for (const s of arr) ctx.rect(s.x - s.size / 2, s.y - s.size / 2, s.size, s.size);
      ctx.fill();
    }
    ctx.restore();
  }
}
