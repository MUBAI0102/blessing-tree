/**
 * 分享卡 · 1080 × 1440
 *
 * 纯 Canvas 2D 绘制，零依赖、零外部资源（字体只用系统 serif）。
 * 挂饰优先复用 TreeScene.drawPreview（和站内挂饰同款），
 * 万一 tree.js 不可用，本文件自带一份简化绘制兜底。
 *
 * 用法：
 *   import { renderShareCard } from './sharecard.js';
 *   const dataURL = renderShareCard({ wish, name, shape, color, no, phase, siteTitle, hostName, lightAt });
 */

import { TreeScene } from './tree.js';

export const CARD_W = 1080;
export const CARD_H = 1440;

const FONT_SERIF = '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", "SimSun", serif';
const FONT_LATIN = 'Georgia, "Times New Roman", "Songti SC", "STSong", serif';

/* 和 tree.js 的挂饰配色保持同一套语义 */
const PALETTE = {
  gold: { hi: '#fff7d4', mid: '#f2d18d', lo: '#a97c3f', glow: [255, 217, 138] },
  ice: { hi: '#f2fbff', mid: '#b3d8ff', lo: '#4d7cae', glow: [191, 228, 255] },
  pearl: { hi: '#fffdf6', mid: '#eee5d6', lo: '#a49e92', glow: [255, 242, 217] },
  rose: { hi: '#ffedf1', mid: '#eba7b6', lo: '#91566a', glow: [255, 194, 206] },
  pine: { hi: '#e6f8ea', mid: '#8fcaa6', lo: '#3d6c54', glow: [185, 232, 200] },
  crimson: { hi: '#ffe1e1', mid: '#d76a6a', lo: '#7c2c2c', glow: [255, 157, 157] },
};

const TAU = Math.PI * 2;

/* ------------------------------------------------------------------ *
 * 对外入口
 * ------------------------------------------------------------------ */

export function renderShareCard(options = {}) {
  const opts = normalizeOptions(options);
  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('这个浏览器画不出分享卡');

  paintBackground(ctx, opts);
  paintStars(ctx);
  paintFrame(ctx);
  paintOrnament(ctx, opts);
  paintText(ctx, opts);
  paintSnow(ctx);

  try {
    return canvas.toDataURL('image/png');
  } catch (err) {
    /* 个别旧内核会把 PNG 编码失败，退 JPEG */
    return canvas.toDataURL('image/jpeg', 0.92);
  }
}

function normalizeOptions(o) {
  const phase = o.phase === 'lit' ? 'lit' : 'growing';
  return {
    wish: String(o.wish || '').trim() || '（这句愿望藏起来了）',
    name: String(o.name || '').trim(),
    shape: typeof o.shape === 'string' ? o.shape : 'ball',
    color: typeof o.color === 'string' ? o.color : 'gold',
    no: Number.isFinite(Number(o.no)) && Number(o.no) > 0 ? Math.floor(Number(o.no)) : 1,
    phase,
    lit: phase === 'lit',
    siteTitle: String(o.siteTitle || '').trim() || '平安夜 · 愿望树',
    hostName: String(o.hostName || '').trim(),
    lightAt: Number(o.lightAt) || 0,
    total: Number.isFinite(Number(o.total)) ? Number(o.total) : 0,
  };
}

/* ------------------------------------------------------------------ *
 * 背景
 * ------------------------------------------------------------------ */

function paintBackground(ctx, opts) {
  const sky = ctx.createLinearGradient(0, 0, 0, CARD_H);
  sky.addColorStop(0, '#03070f');
  sky.addColorStop(0.34, '#061020');
  sky.addColorStop(0.72, '#081426');
  sky.addColorStop(1, '#040a16');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  // 右上角的一道冷光
  let wash = ctx.createRadialGradient(790, -180, 60, 790, -180, 980);
  wash.addColorStop(0, 'rgba(62,104,158,0.32)');
  wash.addColorStop(0.55, 'rgba(46,80,128,0.12)');
  wash.addColorStop(1, 'rgba(40,70,120,0)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  // 挂饰背后的暖光
  wash = ctx.createRadialGradient(540, 500, 30, 540, 500, 680);
  wash.addColorStop(0, opts.lit ? 'rgba(255,214,150,0.22)' : 'rgba(255,204,136,0.13)');
  wash.addColorStop(0.42, opts.lit ? 'rgba(178,212,255,0.1)' : 'rgba(150,190,250,0.05)');
  wash.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  // 底部收暗
  wash = ctx.createLinearGradient(0, CARD_H * 0.62, 0, CARD_H);
  wash.addColorStop(0, 'rgba(2,5,11,0)');
  wash.addColorStop(1, 'rgba(2,5,11,0.72)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  // 四周暗角
  wash = ctx.createRadialGradient(540, 650, 340, 540, 650, 960);
  wash.addColorStop(0, 'rgba(0,0,0,0)');
  wash.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
}

function paintStars(ctx) {
  const rng = mulberry32(20261224);
  ctx.save();
  for (let i = 0; i < 220; i++) {
    const x = rng() * CARD_W;
    const y = rng() * CARD_H * 0.94;
    const r = 0.5 + rng() * 1.9;
    const a = 0.04 + rng() * 0.34;
    ctx.fillStyle = `rgba(186,216,255,${a.toFixed(3)})`;
    ctx.fillRect(x, y, r, r);
  }
  // 少量亮星光晕
  for (let i = 0; i < 26; i++) {
    const x = rng() * CARD_W;
    const y = rng() * CARD_H * 0.7;
    const g = ctx.createRadialGradient(x, y, 0, x, y, 2 + rng() * 7);
    g.addColorStop(0, 'rgba(224,238,255,0.42)');
    g.addColorStop(0.45, 'rgba(186,216,255,0.13)');
    g.addColorStop(1, 'rgba(170,205,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function paintSnow(ctx) {
  const rng = mulberry32(1205);
  ctx.save();
  for (let i = 0; i < 110; i++) {
    const x = rng() * CARD_W;
    const y = rng() * CARD_H;
    const r = 0.9 + rng() * 2.3;
    const a = 0.06 + rng() * 0.2;
    ctx.fillStyle = `rgba(236,244,255,${a.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }
  for (let i = 0; i < 14; i++) {
    const x = rng() * CARD_W;
    const y = rng() * CARD_H;
    const r = 3 + rng() * 5;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(236,244,255,0.16)');
    g.addColorStop(1, 'rgba(236,244,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function paintFrame(ctx) {
  ctx.save();
  ctx.strokeStyle = 'rgba(190,216,255,0.16)';
  ctx.lineWidth = 1.5;
  roundRect(ctx, 54, 54, CARD_W - 108, CARD_H - 108, 18);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(190,216,255,0.06)';
  ctx.lineWidth = 1;
  roundRect(ctx, 68, 68, CARD_W - 136, CARD_H - 136, 12);
  ctx.stroke();

  // 四角小星
  ctx.fillStyle = 'rgba(240,211,154,0.42)';
  ctx.font = `20px ${FONT_LATIN}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const [x, y] of [
    [92, 92],
    [CARD_W - 92, 92],
    [92, CARD_H - 92],
    [CARD_W - 92, CARD_H - 92],
  ]) {
    ctx.fillText('✦', x, y);
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ *
 * 挂饰
 * ------------------------------------------------------------------ */

function paintOrnament(ctx, opts) {
  const cx = CARD_W / 2;
  const cy = 496;
  const SIZE = 560; // 离屏画布边长，挂饰本体约占 45%

  // 背后光晕
  const halo = ctx.createRadialGradient(cx, cy, 20, cx, cy, 300);
  halo.addColorStop(0, opts.lit ? 'rgba(255,222,168,0.3)' : 'rgba(255,214,150,0.17)');
  halo.addColorStop(0.45, opts.lit ? 'rgba(180,212,255,0.12)' : 'rgba(160,198,255,0.06)');
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, 300, 0, TAU);
  ctx.fill();

  // 一圈极细的星轨
  ctx.save();
  ctx.strokeStyle = 'rgba(190,216,255,0.2)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, 178, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(240,211,154,0.12)';
  ctx.beginPath();
  ctx.arc(cx, cy, 192, 0, TAU);
  ctx.stroke();
  ctx.restore();

  if (paintFromScene(ctx, cx, cy, SIZE, opts)) return;
  paintFallbackOrnament(ctx, cx, cy, 128, opts);
}

function paintFromScene(ctx, cx, cy, size, opts) {
  try {
    if (!TreeScene || typeof TreeScene.drawPreview !== 'function') return false;
    const tmp = document.createElement('canvas');
    tmp.width = size;
    tmp.height = size;
    const probe = tmp.getContext('2d');
    if (!probe) return false;
    TreeScene.drawPreview(tmp, {
      shape: opts.shape,
      color: opts.color,
      size,
      mode: opts.lit ? 'lit' : 'dark',
    });
    ctx.save();
    ctx.drawImage(tmp, cx - size / 2, cy - size / 2, size, size);
    ctx.restore();
    return true;
  } catch (err) {
    return false;
  }
}

/* 兜底的简化挂饰（只在 tree.js 不可用时用） */
function paintFallbackOrnament(ctx, cx, cy, r, opts) {
  const p = PALETTE[opts.color] || PALETTE.gold;
  ctx.save();
  ctx.translate(cx, cy);

  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 1.9);
  glow.addColorStop(0, `rgba(${p.glow.join(',')},0.3)`);
  glow.addColorStop(0.5, `rgba(${p.glow.join(',')},0.08)`);
  glow.addColorStop(1, `rgba(${p.glow.join(',')},0)`);
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.9, 0, TAU);
  ctx.fill();

  const shape = opts.shape;
  if (shape === 'star') {
    starPath(ctx, r);
    const g = ctx.createLinearGradient(-r, -r, r, r);
    g.addColorStop(0, p.hi);
    g.addColorStop(0.55, p.mid);
    g.addColorStop(1, p.lo);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = `rgba(${p.glow.join(',')},0.5)`;
    ctx.lineWidth = r * 0.06;
    ctx.stroke();
  } else if (shape === 'bell') {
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
    ctx.fillStyle = p.lo;
    ctx.beginPath();
    ctx.arc(0, r * 0.72, r * 0.16, 0, TAU);
    ctx.fill();
  } else if (shape === 'candy') {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const path = new Path2D();
    path.moveTo(-r * 0.38, r);
    path.lineTo(-r * 0.38, -r * 0.16);
    path.arc(0, -r * 0.16, r * 0.38, Math.PI, 0, false);
    path.lineTo(r * 0.38, r * 0.16);
    ctx.strokeStyle = '#fff7ef';
    ctx.lineWidth = r * 0.46;
    ctx.stroke(path);
    ctx.strokeStyle = p.mid;
    ctx.lineWidth = r * 0.42;
    ctx.setLineDash([r * 0.26, r * 0.19]);
    ctx.stroke(path);
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = r * 0.1;
    ctx.stroke(path);
  } else if (shape === 'snowflake') {
    ctx.strokeStyle = p.hi;
    ctx.lineWidth = Math.max(1.4, r * 0.12);
    ctx.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * r * 0.92, Math.sin(a) * r * 0.92);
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
  } else {
    // ball
    ctx.strokeStyle = 'rgba(214,226,240,0.5)';
    ctx.lineWidth = Math.max(1, r * 0.07);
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
    g.addColorStop(1, 'rgba(8,14,24,0.9)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.32, -r * 0.42, r * 0.24, r * 0.12, -0.55, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ *
 * 文字
 * ------------------------------------------------------------------ */

function paintText(ctx, opts) {
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  // 顶部：日期 + 站点名
  ctx.font = `22px ${FONT_LATIN}`;
  ctx.fillStyle = 'rgba(240,211,154,0.92)';
  drawTracked(ctx, '2026 · 平安夜', CARD_W / 2, 148, 6, 'center');

  ctx.font = `30px ${FONT_SERIF}`;
  ctx.fillStyle = 'rgba(255,250,238,0.7)';
  drawTracked(ctx, opts.siteTitle, CARD_W / 2, 204, 3, 'center');

  // 愿望正文：自动选字号（标点不孤行 + 不超宽 + 最多 5 行）
  const maxWidth = 812;
  let fontSize = 30;
  let lines = [];
  for (let fs = 46; fs >= 24; fs -= 1) {
    ctx.font = `${fs}px ${FONT_SERIF}`;
    const wrapped = wrapText(ctx, opts.wish, maxWidth);
    const widest = wrapped.reduce((max, line) => Math.max(max, ctx.measureText(line).width), 0);
    const clean = !wrapped.some(isPunctOnlyLine) && widest <= maxWidth && wrapped.length <= 5;
    if (clean) {
      fontSize = fs;
      lines = wrapped;
      break;
    }
    if (fs === 24) {
      fontSize = fs;
      lines = wrapped;
    }
  }
  lines = lines.filter((line) => line.length > 0);
  if (!lines.length) lines = [opts.wish];
  if (lines.length > 5) {
    lines = lines.slice(0, 5);
    lines[4] = trimWithEllipsis(ctx, lines[4] + '…', maxWidth);
    if (lines.length > 1 && isPunctOnlyLine(lines[4])) {
      lines[3] = trimWithEllipsis(ctx, lines[3] + lines[4], maxWidth);
      lines = lines.slice(0, 4);
    }
  }

  const lineHeight = Math.round(fontSize * 1.55);
  let y = 700;
  ctx.font = `${fontSize}px ${FONT_SERIF}`;
  ctx.fillStyle = '#fdf6e8';
  ctx.shadowColor = 'rgba(255,220,160,0.22)';
  ctx.shadowBlur = 22;
  for (const line of lines) {
    ctx.fillText(line, CARD_W / 2 - ctx.measureText(line).width / 2, y);
    y += lineHeight;
  }
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';

  if (opts.name) {
    y += 44;
    ctx.font = `26px ${FONT_SERIF}`;
    ctx.fillStyle = 'rgba(240,211,154,0.84)';
    const label = `—— ${opts.name}`;
    ctx.fillText(label, CARD_W / 2 - ctx.measureText(label).width / 2, y);
  }

  // 细线
  y += 30;
  ctx.strokeStyle = 'rgba(190,216,255,0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(CARD_W / 2 - 40, y);
  ctx.lineTo(CARD_W / 2 + 40, y);
  ctx.stroke();

  // 第 N 个愿望 · 已封存 / 已点亮
  y += 52;
  ctx.font = `23px ${FONT_LATIN}`;
  ctx.fillStyle = 'rgba(240,211,154,0.94)';
  drawTracked(ctx, `第 ${opts.no} 个愿望 · ${opts.lit ? '已点亮' : '已封存'}`, CARD_W / 2, y, 4, 'center');

  // 点亮时间
  y += 46;
  ctx.font = `21px ${FONT_LATIN}`;
  ctx.fillStyle = 'rgba(169,186,210,0.82)';
  drawTracked(ctx, `${formatLightAt(opts.lightAt)} 一起点亮`, CARD_W / 2, y, 2, 'center');

  // 底部两行
  ctx.font = `19px ${FONT_SERIF}`;
  ctx.fillStyle = 'rgba(169,186,210,0.56)';
  const footNote = opts.lit ? '树亮了。所有的愿望，一起亮。' : '点亮之前，只有你一个人看得见。';
  ctx.fillText(footNote, CARD_W / 2 - ctx.measureText(footNote).width / 2, CARD_H - 152);

  const bottom = opts.hostName ? `${opts.siteTitle} · ${opts.hostName}` : opts.siteTitle;
  ctx.font = `21px ${FONT_SERIF}`;
  ctx.fillStyle = 'rgba(255,250,238,0.5)';
  drawTracked(ctx, bottom, CARD_W / 2, CARD_H - 106, 2, 'center');

  ctx.restore();
}

/* ------------------------------------------------------------------ *
 * 工具
 * ------------------------------------------------------------------ */

/* 中文断行：收尾标点不许出现在行首，开头标点不许留在行尾 */
const CLOSING_PUNCT = new Set(Array.from('。，、；：！？）】」』》〉…～·'));
const OPENING_PUNCT = new Set(Array.from('（【「『《〈“‘'));

function isClosingPunct(ch) {
  return CLOSING_PUNCT.has(ch);
}

function isOpeningPunct(ch) {
  return OPENING_PUNCT.has(ch);
}

function isPunctOnlyLine(line) {
  const chars = Array.from(String(line).replace(/\s/g, ''));
  return chars.length > 0 && chars.every((ch) => CLOSING_PUNCT.has(ch) || OPENING_PUNCT.has(ch));
}

function wrapText(ctx, text, maxWidth) {
  const chars = Array.from(String(text));
  const lines = [];
  let line = '';
  const pushLine = () => {
    if (line) {
      lines.push(line);
      line = '';
    }
  };

  for (const ch of chars) {
    if (ch === '\n') {
      pushLine();
      continue;
    }
    if (!line) {
      // 行首遇到收尾标点：收进上一行，绝不让标点单独起行
      if (isClosingPunct(ch) && lines.length) {
        lines[lines.length - 1] += ch;
        continue;
      }
      line = ch;
      continue;
    }
    if (ctx.measureText(line + ch).width <= maxWidth) {
      line += ch;
      continue;
    }
    // 放不下了：收尾标点可以「挤」进本行（超宽由选字号环节收敛）
    if (isClosingPunct(ch)) {
      line += ch;
      pushLine();
      continue;
    }
    // 行尾是开头标点：把它带到下一行
    const last = line[line.length - 1];
    if (isOpeningPunct(last) && line.length > 1) {
      line = line.slice(0, -1);
      pushLine();
      line = last + ch;
      continue;
    }
    pushLine();
    line = ch;
  }
  pushLine();

  // 兜底：任何单标点行都并回上一行
  for (let i = lines.length - 1; i > 0; i--) {
    if (isPunctOnlyLine(lines[i])) {
      lines[i - 1] += lines[i];
      lines.splice(i, 1);
    }
  }
  return lines.map((s) => s.replace(/\s+$/, '')).filter((s, i, arr) => s || arr.length === 1);
}

function trimWithEllipsis(ctx, text, maxWidth) {
  let out = text;
  while (out.length > 1 && ctx.measureText(out).width > maxWidth) {
    out = out.slice(0, -2) + '…';
  }
  return out;
}

function drawTracked(ctx, text, x, y, spacing, align = 'left') {
  const chars = Array.from(String(text));
  if (!chars.length) return;
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  let total = widths.reduce((a, b) => a + b, 0) + spacing * (chars.length - 1);
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  const prevAlign = ctx.textAlign;
  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], cx, y);
    cx += widths[i] + spacing;
  }
  ctx.textAlign = prevAlign;
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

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

function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function formatLightAt(ms) {
  const t = Number(ms);
  if (!Number.isFinite(t) || t <= 0) return '2026.12.24 20:00';
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(t));
    const pick = (type) => {
      const found = parts.find((p) => p.type === type);
      return found ? found.value : '';
    };
    const year = pick('year');
    const month = pick('month');
    const day = pick('day');
    const hour = pick('hour') === '24' ? '00' : pick('hour');
    const minute = pick('minute');
    if (!year || !month || !day) return '2026.12.24 20:00';
    return `${year}.${month}.${day} ${hour}:${minute}`;
  } catch (err) {
    return '2026.12.24 20:00';
  }
}
