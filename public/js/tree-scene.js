/**
 * tree-scene.js — 圣诞树 3D 场景（Three.js）
 *
 * 场景代码改编自 xmtree.gift4ui.com（其站点内公开源码），仅作本项目视觉复用：
 * 极光/雪山/冰湖 backdrop shader、粒子树、螺旋灯带、树顶星、雪花、金尘、
 * 烟花、倒影、相机与点亮时间线均来自该参考站，已按本产品的接口与布局做了裁剪与改写；
 * 礼物表单、音频、letter/finale、录制/二维码等与视觉无关的部分全部移除。
 *
 * 与参考站不同的部分（background 场景切换）：
 *  - galaxy/fireplace/forest/lake 四套背景，由 tree.js 的 opts.background / setBackground() 切换；
 *  - 由 createTreeWorld() 创建一套独立世界（可随树切换重建），renderer 按 canvas 复用；
 *  - 暗态：同一棵粒子树压到极低亮度形成暗树轮廓，挂饰层由 tree.js 挂到 ornamentGroup；
 *  - 点亮时间线用我们的 9s / 3s 时长重新标定；
 *  - 3D 环绕只旋转 treeGroup（不影响背景与雪花相机）；
 *  - 8 套主题通过 uniforms / 粒子顶点色 / 星与烟花配色注入。
 */

import * as THREE from '../vendor/three/build/three.module.min.js';
import { EffectComposer } from '../vendor/three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../vendor/three/examples/jsm/postprocessing/OutputPass.js';
import { CODEX_BACKGROUND_GLSL } from './backgrounds-codex.js';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const RENDERER_CACHE = new WeakMap();

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const fract = (v) => v - Math.floor(v);

export function createTreeWorld(GL_CANVAS, options = {}) {
  const OPTIONS = options || {};
const CONFIG = {
  seed: OPTIONS.seed || 20261225,
  duration: OPTIONS.revealDuration || 9,

  timeline: {
    intro: 1.4, flight: 2.35, grow: 6.6, burst: 7.4, reveal: 9.0,
  },

  tree: {
    height: OPTIONS.shape ? OPTIONS.shape.height : 1.85,
    radius: OPTIONS.shape ? OPTIONS.shape.radius : 0.78,
    tiers: OPTIONS.shape ? OPTIONS.shape.tiers : 11,
    count: OPTIONS.count || 25000,
    mobileCount: OPTIONS.mobileCount || 8000,
    spiralTurns: OPTIONS.shape ? OPTIONS.shape.spiralTurns : 5,
    spiralPhase: Math.PI,
    branches: OPTIONS.shape ? OPTIONS.shape.branches : 9,
  },

  ornaments: { count: 28 },
  snow: { count: 520, mobileCount: 200 },
  ripples: { rings: 7, perRing: 96 },
  /* ending: particles gather into a year and a heart */
  finale: { text: '2026', start: 15.2, every: 14, rise: 0.9, form: 0.8, hold: 3.6, fade: 1.2, points: 560, mobilePoints: 330 },
  /* drop resolution and particle counts when frames stay slow (?quality=high turns this off) */
  quality: { slowMs: 26, sample: 90 },
  /* tap an ornament to read one of these */
  wishes: ['愿你平安喜乐', '圣诞快乐呀', '所愿皆成真', '新的一年闪闪发光', '愿好运常伴', '今天也要开心', '万事胜意', '温暖过冬'],
  // the letter appears after the show; exports with a letter run this much longer
  letter: { at: 20.4, fade: 0.9, hold: 9 },
  limits: { to: 12, msg: 24, letter: 200, from: 12, letterLines: 10 },   // the server checks the same
  /* particle fireworks behind the tree once it is lit; sizes are fractions of the frame height */
  fireworks: {
    start: 7.4,            // first launch (s): right after the star bursts
    interval: 0.95,        // seconds between shells once the opening volley is over
    rise: 0.85,            // climb time
    life: 2.3,             // burst lifetime
    sparks: 150, mobileSparks: 84,
    trail: 11, mobileTrail: 7,   // samples per spark streak
    radius: [0.15, 0.25],
    brightness: 1.7,       // above 1 feeds the bloom
    reflection: 0.18,      // strength of the copy on the ice
    colors: OPTIONS.theme.fireworks,
  },
  /* pointer stirring the snow; distances are fractions of the frame height */
  mouse: {
    radius: 0.17,          // reach around the pointer
    push: 3.2,             // shove away from the pointer
    wind: 9.0,             // drag along with pointer movement
    spring: 3.0,           // pull back to the natural path
    damping: 2.6,
  },
  /* large snowflakes: fall while the star climbs, then circle the turning tree */
  flakes: {
    count: 250, mobileCount: 90,
    orbitShare: 0.36,       // the rest keep falling across the whole screen
    size: [5, 38],           // px at 900px tall, seen from the tree's distance
    rush: 4.0,              // the first snowfall hurries down (extra seconds of travel)...
    rushDecay: 3.5,         // ...and settles to its normal speed over this many seconds
    fall: [0.075, 0.13],     // fall cycles per second
    orbit: [7.0, 9.8],       // falling -> circling blend (s)
    orbitSpeed: [3.0, 5.0],  // times the tree's own spin
    avoid: 0.82,            // how much flakes fade over the star and the lettering
    gap: [0.12, 1.00],       // distance outside the branches
  },
  sparks: 96,

  spin: { period: 34, rampStart: 7.0, rampEnd: 9.5 },

  /* opening camera move: high and wide, circling the tree, down to the home view as it lights */
  opening: {
    orbit: 75,                // degrees travelled around the tree
    ease: 1.6,                // 1 = steady orbit; higher slows more before landing
    descend: [1.5, 7.8],      // seconds: start coming down -> settled
    elevation: 23,            // starting height, as degrees above the foot of the tree
    zoom: [1.8, 1.55],        // starting distance, times normal (wide screen, tall screen)
    treeFoot: [0.34, 0.40],   // starting height of the tree foot in the frame (wide, tall)
    snowSpread: 1.9,          // how much wider the snow lies while seen from far off
  },

  /* golden dust lying in rings on the ice, turning slowly round the tree */
  dust: { count: 18000, mobileCount: 9000, inner: 0.92, outer: 3.0, ringGap: 0.23, period: 85 },

  camera: { fov: 38, height: 0.40, distance: OPTIONS.distance || 4.13, pitch: 5.6, aimX: OPTIONS.desktopAimX != null ? OPTIONS.desktopAimX : -0.17,
    fitHalfWidth: 0.98 },   // narrow screens widen the lens until this much of the scene fits sideways

  bloom: { strength: 0.62, radius: 0.55, threshold: 0.62 },

  greeting: {
    text: 'Merry Christmas',
    font: '"Great Vibes", "Snell Roundhand", "Kaiti SC", "STKaiti", "KaiTi", "Songti SC", cursive',
  },

  code: { width: 0.35, height: 0.8, scroll: 0.026 },  // scroll: source panels per second

  colors: {
    silver: OPTIONS.theme.silver, ice: OPTIONS.theme.ice, beam: OPTIONS.theme.beam,
    gold: OPTIONS.theme.gold, red: OPTIONS.theme.red, green: OPTIONS.theme.green, white: OPTIONS.theme.white,
  },
};

const TAU = Math.PI * 2;

const QUALITY = { level: 0, auto: true, frames: 0, total: 0 };
const DEG = Math.PI / 180;
const ASPECT = 16 / 9;
const TL = CONFIG.timeline;
const IS_MOBILE = !!OPTIONS.mobile;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const fract = (v) => v - Math.floor(v);

/* deterministic PRNG — same geometry on every load */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function twinkle(seed, t) {
  const wave = 0.5 + 0.5 * Math.sin(seed + t);
  return 0.2 + 0.8 * Math.pow(wave, 6);
}

/* =====================================================================
   RENDERER / CAMERA / COMPOSER
   ===================================================================== */
const canvas = GL_CANVAS;
let renderer = RENDERER_CACHE.get(canvas);
if (!renderer) {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, stencil: false, powerPreference: 'high-performance' });
  RENDERER_CACHE.set(canvas, renderer);
}
const BASE_DPR = Math.min(window.devicePixelRatio || 1, (IS_MOBILE ? 1.5 : 1.75) * (OPTIONS.maxDpr || 1));
renderer.setPixelRatio(BASE_DPR);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setClearColor(0x02040a, 1);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, ASPECT, 0.1, 120);
const CAM = CONFIG.camera;
camera.position.set(0, CAM.height, CAM.distance);
camera.lookAt(CAM.aimX, CAM.height + Math.tan(CAM.pitch * DEG) * CAM.distance, 0);
camera.updateMatrixWorld();
scene.add(camera);

const VFOV = CAM.fov * DEG;
const BASE_TAN = Math.tan(VFOV / 2);
const HORIZON_UV = 0.5 - 0.5 * (Math.tan(CAM.pitch * DEG) / Math.tan(VFOV / 2));

/* what the current frame looks like; applyView() keeps it up to date (16:9 values shown) */
const VIEW = {
  aspect: ASPECT, tanHalf: BASE_TAN, half: VFOV / 2, pitch: CAM.pitch * DEG, aimX: CAM.aimX,
  portrait: 0, spread: 1, snowX: 1, snowTop: 3.2, ringTop: 3.0,
  compact: false,        // phone / tablet / tall window
  horizon: HORIZON_UV,
};

const composer = new EffectComposer(renderer);
composer.setPixelRatio(BASE_DPR);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(new THREE.Vector2(1600, 900), CONFIG.bloom.strength, CONFIG.bloom.radius, CONFIG.bloom.threshold);
composer.addPass(bloomPass);
/* r169's blur weights are nearly flat (box-like), which turns bright spots into
   square halos. Swap in a real Gaussian: sigma = old radius, cut off at 2.6 sigma. */
for (const m of bloomPass.separableBlurMaterials) {
  const sigma = m.defines.KERNEL_RADIUS;
  const radius = Math.ceil(sigma * 2.6);
  m.defines.KERNEL_RADIUS = radius;
  m.uniforms.gaussianCoefficients.value =
    Array.from({ length: radius }, (_, i) => 0.39894 * Math.exp(-0.5 * i * i / (sigma * sigma)) / sigma);
  /* Two neighbouring samples can be read at once by letting the GPU blend between them.
     That is exact when source and result have the same size: every vertical pass, and
     the first horizontal one. The shrinking passes keep reading every sample. */
  const weights = m.uniforms.gaussianCoefficients.value;
  const offsets = [], sums = [];
  for (let i = 1; i < radius; i += 2) {
    const a = weights[i], b = i + 1 < radius ? weights[i + 1] : 0;
    sums.push(a + b);
    offsets.push((i * a + (i + 1) * b) / (a + b));
  }
  m.defines.PAIRS = sums.length;
  m.uniforms.pairOffset = { value: offsets };
  m.uniforms.pairWeight = { value: sums };
  m.uniforms.sameSize = { value: m === bloomPass.separableBlurMaterials[0] ? 1 : 0 };
  m.fragmentShader = /* glsl */`
    varying vec2 vUv;
    uniform sampler2D colorTexture;
    uniform vec2 invSize;
    uniform vec2 direction;
    uniform float gaussianCoefficients[KERNEL_RADIUS];
    uniform float pairOffset[PAIRS];
    uniform float pairWeight[PAIRS];
    uniform float sameSize;
    void main(){
      float weightSum = gaussianCoefficients[0];
      vec3 sum = texture2D(colorTexture, vUv).rgb * weightSum;
      vec2 texel = direction * invSize;
      if (direction.y > 0.5 || sameSize > 0.5) {
        for (int i = 0; i < PAIRS; i++) {
          vec2 o = texel * pairOffset[i];
          sum += (texture2D(colorTexture, vUv + o).rgb + texture2D(colorTexture, vUv - o).rgb) * pairWeight[i];
          weightSum += 2.0 * pairWeight[i];
        }
      } else {
        for (int i = 1; i < KERNEL_RADIUS; i++) {
          vec2 o = texel * float(i);
          sum += (texture2D(colorTexture, vUv + o).rgb + texture2D(colorTexture, vUv - o).rgb) * gaussianCoefficients[i];
          weightSum += 2.0 * gaussianCoefficients[i];
        }
      }
      gl_FragColor = vec4(sum / weightSum, 1.0);
    }
  `;
  m.needsUpdate = true;
}
composer.addPass(new OutputPass());

const U = {
  time: { value: 0 },
  pixelRatio: { value: BASE_DPR },
  viewScale: { value: 1 },
};

/* =====================================================================
   BACKDROP — one procedural full-screen shader:
   sky, stars, aurora, mountains, ice, reflections, grade
   ===================================================================== */
const backdropMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uTime: U.time,
    uAspect: { value: ASPECT },
    uHorizon: { value: HORIZON_UV },
    uTreeBase: { value: new THREE.Vector2(0.5, 0.13) },
    uRes: { value: new THREE.Vector2(1600, 900) },
    uTreeGlow: { value: 0 },
    uWide: { value: 1 },
    uGlowX: { value: 1 },
    uPan: { value: 0 },
    uLift: { value: 0 },
    uHigh: { value: 0 },
    uSkySpan: { value: 1 - HORIZON_UV },
    uAuroraA: { value: new THREE.Color(OPTIONS.theme.auroraA) },
    uAuroraB: { value: new THREE.Color(OPTIONS.theme.auroraB) },
    uAuroraC: { value: new THREE.Color(OPTIONS.theme.auroraC) },
    uSkyTint: { value: new THREE.Color(OPTIONS.theme.skyTint || '#ffffff') },
    uTreeGlowCol: { value: new THREE.Color(OPTIONS.theme.glow) },
    /* 背景切换：极光 / 远山 / 湖面 / 暖光 / 月亮 / 星星 / 火光 的权重 */
    uAuroraAmt: { value: 1 },
    uRidgeAmt: { value: 1 },
    uWaterAmt: { value: 1 },
    uWarmAmt: { value: 0 },
    uMoonAmt: { value: 0 },
    uStarAmt: { value: 1 },
    uFireAmt: { value: 0 },
    uTint: { value: new THREE.Color(1, 1, 1) },
    uGroundCol: { value: new THREE.Color(0.01, 0.024, 0.046) },
    uMoonPos: { value: new THREE.Vector2(0.22, 0.72) },
    uMoonCol: { value: new THREE.Color(0.86, 0.94, 1.12) },
    uNewSceneWeights: { value: new THREE.Vector3(0, 0, 0) },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main(){
      vUv = uv;
      gl_Position = vec4(position.xy, 1.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    precision highp float;
    varying vec2 vUv;
    uniform float uTime;
    uniform float uAspect;
    uniform float uHorizon;
    uniform vec2  uTreeBase;
    uniform vec2  uRes;
    uniform float uTreeGlow;
    uniform float uWide;     // < 1 on tall screens, so ridges and curtains keep their shape
    uniform float uGlowX;
    uniform float uPan;      // sideways slide of the distance while the camera circles
    uniform float uLift;     // how far the horizon has moved up the frame
    uniform float uHigh;     // 1 = looking down from the opening position
    uniform float uSkySpan;  // sky height of the home view; keeps the aurora from squashing
    uniform vec3 uAuroraA;
    uniform vec3 uAuroraB;
    uniform vec3 uAuroraC;
    uniform vec3 uSkyTint;
    uniform vec3 uTreeGlowCol;
    uniform float uAuroraAmt;
    uniform float uRidgeAmt;
    uniform float uWaterAmt;
    uniform float uWarmAmt;
    uniform float uMoonAmt;
    uniform float uStarAmt;
    uniform float uFireAmt;
    uniform vec3  uTint;
    uniform vec3  uGroundCol;
    uniform vec2  uMoonPos;
    uniform vec3  uMoonCol;
    uniform vec3  uNewSceneWeights;

    float hash21(vec2 p){
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float vnoise(vec2 p){
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
    }
    float fbm3(vec2 p){
      float v = 0.0;
      v += 0.50 * vnoise(p); p = p * 2.03 + vec2(11.7, 5.1);
      v += 0.25 * vnoise(p); p = p * 2.01 + vec2(5.3, 9.2);
      v += 0.125 * vnoise(p);
      return v / 0.875;
    }

    vec3 curtain(float d, float down, float up, vec3 low, vec3 high){
      float b = exp(-d * d / (d > 0.0 ? up : down));
      return mix(low, high, smoothstep(-0.01, 0.17, d)) * b;
    }

    vec3 aurora(vec2 p){
      float y = (p.y - uHorizon) / uSkySpan;
      if (y < 0.0) return vec3(0.0);
      float x = p.x;
      float mx = (x - 0.5 + uPan) * uWide + 0.5;
      float warp = fbm3(vec2(mx * 3.2 + uTime * 0.015, y * 1.3)) - 0.5;
      float fibre = fbm3(vec2((mx + warp * 0.10) * 46.0 - uTime * 0.05, y * 1.5 + uTime * 0.03));
      float rays = 0.40 + 0.85 * smoothstep(0.25, 0.80, fibre);

      vec3 green  = uAuroraA;
      vec3 teal   = uAuroraB;
      vec3 violet = uAuroraC;

      float envL = 1.0 - smoothstep(0.20, 0.50, x);
      float envR = smoothstep(0.54, 0.78, x);

      float l1 = 0.62 + 0.09 * sin(mx * 10.0 + uTime * 0.10) + warp * 0.24;
      float l2 = 0.86 + 0.05 * sin(mx * 7.0 - uTime * 0.07) + warp * 0.18;
      float r1 = 0.58 + (x - 0.65) * 0.52 + 0.07 * sin(mx * 13.0 - uTime * 0.09) + warp * 0.22;
      float r2 = 0.90 + 0.05 * sin(mx * 9.0 + uTime * 0.08) + warp * 0.20;

      vec3 c = vec3(0.0);
      c += curtain(y - l1, 0.0016, 0.030, green, violet) * envL * 0.52;
      c += curtain(y - l2, 0.0030, 0.012, teal, violet) * envL * 0.28;
      c += curtain(y - r1, 0.0018, 0.036, green, violet) * envR * 0.70;
      c += curtain(y - r2, 0.0040, 0.016, violet, violet) * envR * 0.46;
      return c * rays * uAuroraAmt;
    }

    float peaks(float x, float seed, float freq){
      float a = 1.0 - abs(2.0 * vnoise(vec2(x * freq + seed, seed)) - 1.0);
      float b = 1.0 - abs(2.0 * vnoise(vec2(x * freq * 2.7 + seed * 1.7, seed * 3.0)) - 1.0);
      float c = vnoise(vec2(x * freq * 11.0, seed * 5.0));
      return a * a * 0.68 + b * 0.24 + c * 0.08;
    }

    float starField(vec2 p){
      vec2 g = vec2(p.x * uAspect, p.y) * 190.0;
      vec2 id = floor(g);
      vec2 f = fract(g) - 0.5;
      float h1 = hash21(id);
      float h2 = hash21(id + vec2(19.1, 7.3));
      vec2 off = (vec2(h1, h2) - 0.5) * 0.7;
      float d = length(f - off);
      float core = smoothstep(0.038, 0.0, d);
      float tw = 0.55 + 0.45 * sin(uTime * (0.7 + h1 * 2.2) + h2 * 41.0);
      return core * step(0.995, h1) * tw * (0.20 + 0.80 * h2);
    }

    vec3 water(vec2 p){
      float wy = clamp((uHorizon - p.y) / max(0.0001, uHorizon), 0.0, 1.0);
      vec3 c = mix(vec3(0.010, 0.024, 0.046), vec3(0.0016, 0.0045, 0.011), pow(wy, 0.35));

      float mir = uHorizon + (uHorizon - p.y) * 1.65;
      vec3 refl = aurora(vec2(p.x + 0.0018 * sin(p.y * 140.0 + uTime * 0.9), mir));
      c += refl * 0.36 * exp(-wy * 0.5) * (1.0 - 0.85 * smoothstep(0.0, 0.55, uHigh));

      float streak = fbm3(vec2(p.x * 9.0, p.y * 55.0 + uTime * 0.05));
      c += vec3(0.014, 0.030, 0.055) * streak * exp(-wy * 3.0) * 0.60;

      float bx = (p.x - uTreeBase.x) * uGlowX;
      float below = smoothstep(0.004, 0.10, uTreeBase.y - p.y);
      c += uTreeGlowCol * exp(-bx * bx * 130.0) * below * 0.10 * uTreeGlow * (1.0 - uHigh);

      float baseGlow = exp(-(bx * bx * 320.0 + pow((p.y - uTreeBase.y) / 0.030, 2.0)));
      c += uTreeGlowCol * baseGlow * 0.20 * uTreeGlow;

      c += vec3(0.10, 0.18, 0.32) * exp(-abs(p.y - uHorizon) * 320.0) * 0.42;

      float mrx = (p.x - uMoonPos.x) * uAspect;
      c += uMoonCol * exp(-mrx * mrx * 26.0) * exp(-wy * 1.6) * 0.14 * uMoonAmt;

      /* 壁炉/森林没有湖，把水面替换成对应的地面颜色 */
      vec3 groundC = uGroundCol * (0.42 + 0.58 * smoothstep(0.0, 1.0, wy));
      groundC += uGroundCol * 0.30 * smoothstep(uHorizon - 0.10, uHorizon, p.y);
      c = mix(groundC, c, uWaterAmt);
      return c;
    }

    vec3 moonHalo(vec2 p){
      vec2 d = (p - uMoonPos) * vec2(uAspect, 1.0);
      float r = length(d);
      float halo = exp(-r * 14.0) * 0.34 + exp(-r * 5.0) * 0.03;
      return uMoonCol * halo;
    }

    /* sky, stars, aurora and the two ridges */
    vec3 above(vec2 p){
      float sy = clamp((p.y - uHorizon) / uSkySpan, 0.0, 1.0);

      vec3 c = mix(vec3(0.0048, 0.0110, 0.0250) * uSkyTint, vec3(0.0007, 0.0015, 0.0042) * uSkyTint, pow(sy, 0.5));
      c += vec3(0.010, 0.022, 0.048) * exp(-max(0.0, p.y - uHorizon) * 22.0);

      /* 壁炉：暖色暗墙 + 靠近地面的暖光 */
      if (uWarmAmt > 0.001) {
        vec3 warmC = mix(vec3(0.060, 0.028, 0.016), vec3(0.012, 0.006, 0.004), pow(sy, 0.55));
        warmC += vec3(0.052, 0.022, 0.009) * exp(-max(0.0, p.y - uHorizon) * 7.0);
        c = mix(c, warmC, uWarmAmt);
      }

      c += vec3(0.62, 0.76, 1.0) * starField(p + vec2(uPan, -uLift)) * smoothstep(uHorizon + 0.01, uHorizon + 0.14, p.y) * 0.85 * uStarAmt;
      if (uAuroraAmt > 0.001) c += aurora(p);
      if (uMoonAmt > 0.001) c += moonHalo(p) * uMoonAmt * smoothstep(uHorizon - 0.02, uHorizon + 0.06, p.y);

      if (p.y < uHorizon + 0.145 && uRidgeAmt > 0.001) {      // no peak reaches higher than this
        float mx = (p.x - 0.5 + uPan) * uWide + 0.5;
        float env = 0.34 + 0.66 * smoothstep(0.08, 0.34, abs(p.x - 0.53));
        float farTop  = uHorizon + 0.006 + 0.135 * pow(peaks(mx, 5.0, 6.0), 2.0) * env;
        float nearTop = uHorizon + 0.004 + 0.062 * pow(peaks(mx, 11.0, 8.0), 2.2) * env;

        float farFill = (1.0 - smoothstep(farTop - 0.0012, farTop + 0.0012, p.y)) * uRidgeAmt;
        float lit = smoothstep(-0.10, 0.10, peaks(mx + 0.012, 5.0, 6.0) - peaks(mx - 0.012, 5.0, 6.0));
        float grain = vnoise(vec2((p.x + uPan) * 150.0 + p.y * 90.0, (p.y - uLift) * 120.0));
        float snowCap = smoothstep(0.050, 0.004, farTop - p.y + 0.022 * grain);
        vec3 snowCol = mix(vec3(0.032, 0.058, 0.115), vec3(0.125, 0.200, 0.340), lit);
        c = mix(c, mix(vec3(0.012, 0.022, 0.042), snowCol, snowCap), farFill);

        float nearFill = (1.0 - smoothstep(nearTop - 0.0012, nearTop + 0.0012, p.y)) * uRidgeAmt;
        float lit2 = smoothstep(-0.10, 0.10, peaks(mx + 0.010, 11.0, 8.0) - peaks(mx - 0.010, 11.0, 8.0));
        float cap2 = smoothstep(0.022, 0.002, nearTop - p.y + 0.012 * grain);
        c = mix(c, mix(vec3(0.004, 0.009, 0.018), mix(vec3(0.012, 0.024, 0.048), vec3(0.045, 0.078, 0.140), lit2), cap2), nearFill);
      }
      return c;
    }

    /*__CODEX__*/

    vec3 groundOnly(vec2 q){
      float wy = clamp((uHorizon - q.y) / max(0.0001, uHorizon), 0.0, 1.0);
      return uGroundCol * (0.42 + 0.58 * smoothstep(0.0, 1.0, wy));
    }

    void main(){
      vec2 p = vUv;
      float newW = clamp(uNewSceneWeights.x + uNewSceneWeights.y + uNewSceneWeights.z, 0.0, 1.0);
      vec3 cNew = vec3(0.0);
      if (newW > 0.001) {
        vec2 np = (p - 0.5) * vec2(uAspect, 1.0);
        if (uNewSceneWeights.x > 0.001) cNew += cxSceneFireplace(np, uTime) * uNewSceneWeights.x * CX_GAIN_FIRE;
        if (uNewSceneWeights.y > 0.001) cNew += cxSceneForest(np, uTime) * uNewSceneWeights.y * CX_GAIN_FOREST;
        if (uNewSceneWeights.z > 0.001) cNew += cxSceneLake(np, uTime) * uNewSceneWeights.z * CX_GAIN_LAKE;
        cNew = pow(max(cNew, vec3(0.0)), vec3(CX_GAMMA));
      }
      vec3 c;
      if (newW > 0.999) {
        c = cNew;                      // skip the galaxy shader completely
      } else {
      bool hasWater = uWaterAmt > 0.001;
      if (p.y < uHorizon - 0.002) {
        c = hasWater ? water(p) : groundOnly(p);
      } else {
        c = above(p);
        if (p.y < uHorizon) {
          vec3 low = hasWater ? water(p) : groundOnly(p);
          c = mix(c, low, 1.0 - smoothstep(uHorizon - 0.002, uHorizon, p.y));
        }
      }

      /* 壁炉底部火光 */
      if (uFireAmt > 0.001) {
        float bxF = (p.x - uTreeBase.x);
        float fire = exp(-(bxF * bxF * 26.0 + pow((p.y - uTreeBase.y) / 0.24, 2.0)));
        c += vec3(0.145, 0.060, 0.020) * fire * uFireAmt;
      }
      c *= uTint;

      vec2 v = (p - 0.5) * vec2(uAspect, 1.0);
      float vig = smoothstep(1.18, 0.20, length(v));
      c *= mix(0.66, 1.0, vig);
      c *= mix(0.80, 1.0, smoothstep(0.0, 0.46, p.x));
      if (newW > 0.001) c = mix(c, cNew, newW);
      }

      gl_FragColor = vec4(c, 1.0);       // the film grain is added when it is put on screen
    }
  `,
  depthTest: false,
  depthWrite: false,
});
backdropMaterial.fragmentShader = backdropMaterial.fragmentShader.replace('/*__CODEX__*/', CODEX_BACKGROUND_GLSL);

/* The backdrop is by far the costliest shader, and it only drifts slowly once the camera
   is still. So it is drawn into a texture: all of it whenever the view changes, otherwise
   one third per frame. Putting that texture on screen, with the film grain, costs little. */
let bgBakeScale = 1;
const bake = {
  target: new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }),
  scene: new THREE.Scene(),
  key: '',
  strip: 0,
};
{
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), backdropMaterial);
  quad.frustumCulled = false;
  bake.scene.add(quad);
}
const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
  uniforms: { tBaked: { value: bake.target.texture }, uTime: U.time, uRes: backdropMaterial.uniforms.uRes },
  vertexShader: backdropMaterial.vertexShader,
  fragmentShader: /* glsl */`
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D tBaked;
    uniform float uTime;
    uniform vec2 uRes;
    float hash21(vec2 p){
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    void main(){
      vec3 c = texture2D(tBaked, vUv).rgb;
      float g = hash21(vUv * uRes + fract(uTime) * 37.0);
      c += (g - 0.5) * 0.006;
      gl_FragColor = vec4(max(c, 0.0), 1.0);
    }
  `,
  depthTest: false,
  depthWrite: false,
}));
backdrop.frustumCulled = false;
backdrop.renderOrder = -100;
scene.add(backdrop);

/* =====================================================================
   SHARED STATE
   ===================================================================== */
const PROGRESS = { value: 0 };      // 0..1 growth of the spiral == tree reveal
const TREE = { H: CONFIG.tree.height, R: CONFIG.tree.radius, TIERS: CONFIG.tree.tiers };
const treeGroup = new THREE.Group();
scene.add(treeGroup);

/* =====================================================================
   TREE — 25 000 silver particles, 12 drooping branch tiers
   ===================================================================== */
function treeRadius(h, angle, tier) {
  const local = h * TREE.TIERS - tier;           // 0 at tier bottom → 1 at tier top
  const flare = 0.64 + 0.36 * Math.pow(1 - local, 0.75);   // branch skirt: wide, then a notch
  const tierScale = 1 + 0.055 * Math.sin(tier * 2.4 + 1.3) + 0.025 * Math.sin(tier * 5.1);
  const ripple = 1 + 0.055 * Math.sin(angle * CONFIG.tree.branches + tier * 3.33) + 0.018 * Math.sin(angle * 3 - 0.6);
  return (1 - h) * flare * tierScale * ripple;
}

function buildTree(count) {
  const rnd = mulberry32(CONFIG.seed);
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const scatter = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  const size = new Float32Array(count);
  const bright = new Float32Array(count);
  const threshold = new Float32Array(count);
  const angleAttr = new Float32Array(count);
  const outer = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    let h = 1 - Math.pow(1 - rnd(), 0.48);
    const isTip = rnd() < 0.14;
    if (isTip) {
      const t = Math.floor(rnd() * TREE.TIERS);
      h = (t + 0.02 + rnd() * 0.06) / TREE.TIERS;
    }
    let angle = rnd() * TAU;
    const tier = Math.min(TREE.TIERS - 1, Math.floor(h * TREE.TIERS));
    const local = h * TREE.TIERS - tier;
    if (isTip || rnd() < 0.38) {
      const k = Math.floor(rnd() * CONFIG.tree.branches);
      angle = (k / CONFIG.tree.branches) * TAU + tier * 0.37 + (rnd() - 0.5) * (isTip ? 0.52 : 0.36);
    }

    const shell = isTip || rnd() < 0.78;
    const rf = isTip ? 0.97 + 0.03 * rnd() : shell ? 0.945 + 0.055 * rnd() : Math.pow(rnd(), 2.2) * 0.72;
    const radius = treeRadius(h, angle, tier) * TREE.R * rf;

    const droop = 0.085 * Math.pow(rf, 3) * (1 - local * 0.6);
    const ragged = (rnd() - 0.5) * 0.036 + 0.014 * Math.sin(angle * CONFIG.tree.branches + tier * 3.33) * rf;
    const y = h * TREE.H - droop + ragged;

    pos[i * 3] = Math.cos(angle) * radius;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = Math.sin(angle) * radius;

    const scatLen = 0.30 + rnd() * 0.95;
    const scatAngle = angle + (rnd() - 0.5) * 0.8;
    scatter[i * 3] = Math.cos(scatAngle) * scatLen;
    scatter[i * 3 + 1] = (rnd() - 0.5) * 0.55 + 0.08;
    scatter[i * 3 + 2] = Math.sin(scatAngle) * scatLen;

    const tint = rnd();
    const T = OPTIONS.theme.treeTints;
    let r, g, b;
    if (tint < T[0][3]) { r = T[0][0]; g = T[0][1]; b = T[0][2]; }
    else if (tint < T[0][3] + T[1][3]) { r = T[1][0]; g = T[1][1]; b = T[1][2]; }
    else { r = T[2][0]; g = T[2][1]; b = T[2][2]; }
    col[i * 3] = r; col[i * 3 + 1] = g; col[i * 3 + 2] = b;

    const tip = isTip;
    const tierBoost = 0.30 + 1.15 * Math.pow(1 - local, 1.8);
    bright[i] = (tip ? 0.80 + 0.24 * rnd() : shell ? 0.55 + 0.38 * rnd() : 0.045 + 0.075 * rnd()) * tierBoost * (tip ? 1.0 : 0.92);
    size[i] = (tip ? 5.6 + rnd() * 2.2 : shell ? 4.4 + rnd() * 3.0 : 1.8 + rnd() * 1.6);
    seed[i] = rnd() * TAU * 4;
    threshold[i] = clamp01(h + (rnd() - 0.5) * 0.05);
    angleAttr[i] = angle;
    outer[i] = shell ? 1 : 0.5;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aScatter', new THREE.BufferAttribute(scatter, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aBright', new THREE.BufferAttribute(bright, 1));
  geo.setAttribute('aThreshold', new THREE.BufferAttribute(threshold, 1));
  geo.setAttribute('aAngle', new THREE.BufferAttribute(angleAttr, 1));
  geo.setAttribute('aOuter', new THREE.BufferAttribute(outer, 1));

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: U.time,
      uProgress: PROGRESS,
      uPixelRatio: U.pixelRatio,
      uViewScale: U.viewScale,
      uAlpha: { value: 0.40 },
      uCamDist: { value: CAM.distance },
    },
    vertexShader: /* glsl */`
      uniform float uTime;
      uniform float uProgress;
      uniform float uPixelRatio;
      uniform float uAlpha;
      uniform float uCamDist;
      uniform float uViewScale;
      attribute vec3  aColor;
      attribute vec3  aScatter;
      attribute float aSeed;
      attribute float aSize;
      attribute float aBright;
      attribute float aThreshold;
      attribute float aAngle;
      attribute float aOuter;
      varying vec3  vColor;
      varying float vAlpha;

      void main(){
        float q = smoothstep(aThreshold * 0.85, aThreshold * 0.85 + 0.15, uProgress);
        float gather = 1.0 - pow(1.0 - q, 3.0);
        vec3 p = position + aScatter * (1.0 - gather);

        float breathe = 1.0 + 0.011 * sin(3.0 * aAngle - uTime * 0.7) * aOuter;
        p.xz *= breathe;

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;

        float wave = 0.5 + 0.5 * sin(aSeed + uTime * 1.3);
        float spark = 0.2 + 0.8 * pow(wave, 6.0);
        float tw = 0.44 + 0.56 * spark;
        float dist = max(0.001, -mv.z);

        float front = clamp((uCamDist - dist) * 0.60 + 0.5, 0.0, 1.0);
        gl_PointSize = aSize * 1.24 * uPixelRatio * uViewScale * (2.25 / dist) * mix(0.72, 1.0, q) * mix(0.85, 1.08, front);
        float baseFade = smoothstep(0.0, 0.055, p.y);
        vAlpha = aBright * q * uAlpha * mix(0.86, 1.0, spark) * mix(0.32, 1.0, front) * baseFade;
        vColor = aColor * mix(0.88, 1.28, spark);
      }
    `,
    fragmentShader: /* glsl */`
      varying vec3  vColor;
      varying float vAlpha;
      void main(){
        vec2 c = gl_PointCoord - 0.5;
        float d = length(c) * 2.0;
        float a = exp(-d * d * 2.8) * smoothstep(1.0, 0.55, d) * vAlpha;
        if (a < 0.004) discard;
        gl_FragColor = vec4(vColor, a);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 4;
  return points;
}

const tree = buildTree(IS_MOBILE ? CONFIG.tree.mobileCount : CONFIG.tree.count);
const treeMaterial = tree.material;
treeGroup.add(tree);

/* a soft volumetric halo built from the same cloud — makes the tree glow */
const treeHaloMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uTime: U.time,
    uProgress: PROGRESS,
    uPixelRatio: U.pixelRatio,
    uViewScale: U.viewScale,
    uAlpha: { value: 0.042 },
    uCamDist: { value: CAM.distance },
    uColor: { value: new THREE.Color(OPTIONS.theme.halo) },
  },
  vertexShader: /* glsl */`
    uniform float uProgress, uPixelRatio, uAlpha, uCamDist, uViewScale;
    attribute vec3 aScatter;
    attribute float aThreshold, aSize, aBright;
    varying float vAlpha;
    void main(){
      float q = smoothstep(aThreshold * 0.85, aThreshold * 0.85 + 0.15, uProgress);
      float gather = 1.0 - pow(1.0 - q, 3.0);
      vec3 p = position + aScatter * (1.0 - gather);
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      gl_Position = projectionMatrix * mv;
      float dist = max(0.001, -mv.z);
      float front = clamp((uCamDist - dist) * 0.6 + 0.5, 0.0, 1.0);
      gl_PointSize = aSize * 3.1 * uPixelRatio * uViewScale * (2.25 / dist);
      float heightFade = mix(0.30, 1.0, smoothstep(0.05, 0.55, position.y / ${TREE.H.toFixed(3)}));
      vAlpha = q * uAlpha * aBright * mix(0.35, 1.0, front) * heightFade;
    }
  `,
  fragmentShader: /* glsl */`
    varying float vAlpha;
    uniform vec3 uColor;
    void main(){
      vec2 c = gl_PointCoord - 0.5;
      float d = length(c) * 2.0;
      float a = exp(-d * d * 2.0) * smoothstep(1.0, 0.2, d) * vAlpha;
      if (a < 0.002) discard;
      gl_FragColor = vec4(uColor, a);
    }
  `,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthTest: false,
  depthWrite: false,
});
const treeHalo = new THREE.Points(tree.geometry, treeHaloMaterial);
treeHalo.frustumCulled = false;
treeHalo.renderOrder = 3;
treeGroup.add(treeHalo);

/* =====================================================================
   SPIRAL BAND — five turns, thick and bright in front, thin behind
   ===================================================================== */
function spiralPoint(h, target = new THREE.Vector3()) {
  const ang = TAU * CONFIG.tree.spiralTurns * h + CONFIG.tree.spiralPhase;
  const r = (1 - h) * TREE.R * 1.09 + 0.02;
  return target.set(Math.cos(ang) * r, h * TREE.H + 0.006, -Math.sin(ang) * r);
}


const SPIRAL_SAMPLES = 2600;
const spiralGeo = new THREE.BufferGeometry();
{
  const pos = new Float32Array(SPIRAL_SAMPLES * 3);
  const hs = new Float32Array(SPIRAL_SAMPLES);
  const seeds = new Float32Array(SPIRAL_SAMPLES);
  const pt = new THREE.Vector3();
  const rnd = mulberry32(CONFIG.seed + 9);
  for (let i = 0; i < SPIRAL_SAMPLES; i++) {
    const h = i / (SPIRAL_SAMPLES - 1);
    spiralPoint(h, pt);
    pos[i * 3] = pt.x;
    pos[i * 3 + 1] = pt.y;
    pos[i * 3 + 2] = pt.z;
    hs[i] = h;
    seeds[i] = rnd() * TAU;
  }
  spiralGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  spiralGeo.setAttribute('aH', new THREE.BufferAttribute(hs, 1));
  spiralGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
}

const spiralMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uTime: U.time,
    uProgress: PROGRESS,
    uOpacity: { value: 1.0 },
    uPixelRatio: U.pixelRatio,
    uViewScale: U.viewScale,
    uCamDist: { value: CAM.distance },
  },
  vertexShader: /* glsl */`
    uniform float uProgress, uPixelRatio, uCamDist, uTime, uOpacity, uViewScale;
    attribute float aH;
    attribute float aSeed;
    varying float vA;
    varying float vF;
    void main(){
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      float dist = max(0.001, -mv.z);
      float front = clamp((uCamDist - dist) * 0.85 + 0.5, 0.0, 1.0);
      float visible = 1.0 - smoothstep(uProgress - 0.006, uProgress + 0.002, aH);
      float ends = mix(0.45, 1.0, smoothstep(0.0, 0.06, aH)) * (1.0 - smoothstep(0.965, 1.0, aH));
      float head = exp(-pow((uProgress - aH) / 0.012, 2.0)) * step(uProgress, 0.9999);
      float tw = 0.85 + 0.15 * sin(aSeed + uTime * 2.2);
      gl_PointSize = mix(2.4, 13.0, pow(front, 1.2)) * uPixelRatio * uViewScale * (2.3 / dist);
      vA = (mix(0.03, 0.24, front) * visible * ends * tw + head * 0.55 * visible) * uOpacity;
      vF = front;
    }
  `,
  fragmentShader: /* glsl */`
    uniform float uOpacity;
    varying float vA;
    varying float vF;
    void main(){
      vec2 c = gl_PointCoord - 0.5;
      float d = length(c) * 2.0;
      float a = exp(-d * d * 2.2) * smoothstep(1.0, 0.45, d) * vA;
      if (a < 0.002) discard;
      vec3 col = mix(vec3(0.18, 0.38, 0.95), vec3(0.86, 0.94, 1.0), vF);
      gl_FragColor = vec4(col, min(a, 1.0));
    }
  `,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthTest: false,
  depthWrite: false,
});

const spiral = new THREE.Points(spiralGeo, spiralMaterial);
spiral.frustumCulled = false;
spiral.renderOrder = 5;
treeGroup.add(spiral);

/* real mirrored copy on the ice */
const mirrorGroup = new THREE.Group();
mirrorGroup.scale.y = -1;
scene.add(mirrorGroup);

function addMirror(source, alphaName, overrides) {
  const m = source.material;
  const vs = m.vertexShader.replace(/}\s*$/, `
        gl_Position.x += sin(position.y * 70.0 + uTime * 1.6) * 0.0035 * gl_Position.w;
        ${alphaName} *= exp(-position.y * 1.9);
      }`);
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...m.uniforms, ...overrides },
    vertexShader: vs,
    fragmentShader: m.fragmentShader,
    transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false,
  });
  const copy = new THREE.Points(source.geometry, mat);
  copy.frustumCulled = false;
  copy.renderOrder = 1;
  mirrorGroup.add(copy);
}
addMirror(tree, 'vAlpha', { uAlpha: { value: 0.08 } });
addMirror(spiral, 'vA', { uOpacity: { value: 0.12 } });

/* =====================================================================
   STAR — extrude geometry + eight-ray additive bloom
   ===================================================================== */
function buildStarMesh() {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 ? 0.037 : 0.088;
    if (i === 0) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.015, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2, curveSegments: 2,
  });
  geo.center();

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(OPTIONS.theme.star) },
      uBright: { value: 1.0 },
    },
    vertexShader: /* glsl */`
      varying vec3 vN;
      varying vec3 vV;
      void main(){
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      uniform float uBright;
      varying vec3 vN;
      varying vec3 vV;
      void main(){
        vec3 n = normalize(vN);
        vec3 v = normalize(vV);
        float ndv = clamp(dot(n, v), 0.0, 1.0);
        vec3 l1 = normalize(vec3(-0.45, 0.80, 0.60));
        vec3 h1 = normalize(v + l1);
        float spec = pow(clamp(dot(n, h1), 0.0, 1.0), 36.0);
        float fres = pow(1.0 - ndv, 2.0);
        vec3 col = uColor * (0.20 + 0.55 * ndv) + vec3(1.0) * spec * 0.65 + uColor * fres * 0.45;
        gl_FragColor = vec4(col * uBright, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 8;
  mesh.frustumCulled = false;
  return mesh;
}

const starGroup = new THREE.Group();
scene.add(starGroup);

const starMesh = buildStarMesh();
starGroup.add(starMesh);

const starGlowMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uTime: U.time,
    uBurst: { value: 0 },
    uOpacity: { value: 0 },
    uColor: { value: new THREE.Color(OPTIONS.theme.star).multiplyScalar(1.15) },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main(){
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    uniform float uTime, uBurst, uOpacity;
    uniform vec3 uColor;
    varying vec2 vUv;
    void main(){
      vec2 q = vUv - 0.5;
      float r = length(q) * 2.0;
      float ang = atan(q.y, q.x);
      float rays = pow(abs(cos(4.0 * ang)), 26.0) * exp(-r * 3.8);
      float core = exp(-r * r * 58.0);
      float pulse = 0.86 + 0.14 * cos(uTime * 1.4);
      float s = (rays * 0.80 + core * 1.05) * pulse * uBurst;
      s *= 1.0 - smoothstep(0.72, 1.0, r);   // fade out before the quad edge
      if (s < 0.003) discard;
      gl_FragColor = vec4(uColor, s * uOpacity);
    }
  `,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthTest: false,
  depthWrite: false,
});

const starGlow = new THREE.Mesh(new THREE.PlaneGeometry(0.40, 0.40), starGlowMaterial);
starGlow.renderOrder = 9;
starGlow.frustumCulled = false;
starGroup.add(starGlow);

/* placeholder group: the product's own wish ornaments are attached here from tree.js */
const ornamentGroup = new THREE.Group();
ornamentGroup.renderOrder = 6;
treeGroup.add(ornamentGroup);

/* =====================================================================
   POINT SYSTEMS — snow, ripples, sparks, comet trail
   ===================================================================== */
const SOFT_POINTS_VERTEX = /* glsl */`
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3  aColor;
  uniform float uPixelRatio;
  uniform float uViewScale;
  uniform float uOpacity;
  varying float vAlpha;
  varying vec3  vColor;
  void main(){
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float d = max(0.05, -mv.z);
    gl_PointSize = min(72.0 * uViewScale, aSize * uPixelRatio * uViewScale * (2.35 / d));
    vAlpha = aAlpha * uOpacity;
    vColor = aColor;
  }
`;

const SOFT_POINTS_FRAGMENT = /* glsl */`
  varying float vAlpha;
  varying vec3  vColor;
  void main(){
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c) * 2.0;
    float a = exp(-d * d * 3.0) * smoothstep(1.0, 0.55, d) * vAlpha;
    if (a < 0.003) discard;
    gl_FragColor = vec4(vColor, a);
  }
`;

function makeSoftPoints(count, opacity) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uPixelRatio: U.pixelRatio, uViewScale: U.viewScale, uOpacity: { value: opacity } },
    vertexShader: SOFT_POINTS_VERTEX,
    fragmentShader: SOFT_POINTS_FRAGMENT,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return points;
}

/* ---------- pointer interaction ----------
   An offset layered on top of each flake's deterministic path. It only runs from the
   live loop (dt > 0), so renderAt() and video export stay exactly reproducible. */
const pointer = { x: 0, y: 0, lastX: 0, lastY: 0, vx: 0, vy: 0, active: false, fresh: true };
let pointerDt = 0;
const nudgeVec = new THREE.Vector3();

function trackPointer(e) {
  const r = GL_CANVAS.getBoundingClientRect();
  const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  if (!inside) { releasePointer(); return; }
  pointer.x = (e.clientX - r.left) / r.height;
  pointer.y = 1 - (e.clientY - r.top) / r.height;
  pointer.active = true;
}
function releasePointer() { pointer.active = false; pointer.fresh = true; }

function onPointerUp(e) { if (e.pointerType !== 'mouse') releasePointer(); }
window.addEventListener('pointermove', trackPointer);
window.addEventListener('pointerdown', trackPointer);
window.addEventListener('pointerup', onPointerUp);
window.addEventListener('pointercancel', releasePointer);
window.addEventListener('blur', releasePointer);

function stepPointer(dt) {
  if (pointer.fresh) { pointer.lastX = pointer.x; pointer.lastY = pointer.y; pointer.vx = pointer.vy = 0; }
  if (pointer.active) pointer.fresh = false;
  const rawX = (pointer.x - pointer.lastX) / Math.max(dt, 1e-3);
  const rawY = (pointer.y - pointer.lastY) / Math.max(dt, 1e-3);
  pointer.vx = clamp(lerp(pointer.vx, rawX, 0.35), -2.5, 2.5);
  pointer.vy = clamp(lerp(pointer.vy, rawY, 0.35), -2.5, 2.5);
  pointer.lastX = pointer.x;
  pointer.lastY = pointer.y;
}

/* store holds [offsetX, offsetY, velocityX, velocityY] per flake, measured on screen;
   returns the shifted position (a shared vector, read it straight away) */
const nudged = new THREE.Vector3();
const nudgeAxis = new THREE.Vector3();
function nudge(store, i, x, y, z) {
  if (pointerDt <= 0) return nudged.set(x, y, z);
  const k = i * 4, M = CONFIG.mouse;
  let ox = store[k], oy = store[k + 1], vx = store[k + 2], vy = store[k + 3];
  let ax = -ox * M.spring, ay = -oy * M.spring;
  nudgeVec.set(x, y, z).project(camera);
  if (pointer.active && nudgeVec.z < 1) {
    const dx = (nudgeVec.x * 0.5 + 0.5) * VIEW.aspect + ox - pointer.x;
    const dy = nudgeVec.y * 0.5 + 0.5 + oy - pointer.y;
    const d = Math.hypot(dx, dy);
    if (d < M.radius) {
      const fall = 1 - d / M.radius;
      const inv = 1 / Math.max(d, 1e-4);
      ax += dx * inv * M.push * fall + (pointer.vx - vx) * M.wind * fall;
      ay += dy * inv * M.push * fall + (pointer.vy - vy) * M.wind * fall;
    }
  }
  const damp = Math.exp(-M.damping * pointerDt);
  vx = (vx + ax * pointerDt) * damp;
  vy = (vy + ay * pointerDt) * damp;
  ox += vx * pointerDt;
  oy += vy * pointerDt;
  store[k] = ox; store[k + 1] = oy; store[k + 2] = vx; store[k + 3] = vy;
  const depth = -nudgeVec.set(x, y, z).applyMatrix4(camera.matrixWorldInverse).z;
  const world = 2 * VIEW.tanHalf * Math.max(0.6, depth);
  nudged.set(x, y, z).addScaledVector(nudgeAxis.setFromMatrixColumn(camera.matrixWorld, 0), ox * world);
  return nudged.addScaledVector(nudgeAxis.setFromMatrixColumn(camera.matrixWorld, 1), oy * world);
}

/* ---------- snow ---------- */
/* The snow fills real space, so the opening move shows its depth. Both layers are laid
   out for the home view, plus a second copy turned to face the starting position; the
   copy fades away as the camera comes round, leaving exactly the home snowfall. */
const homeCamera = new THREE.PerspectiveCamera();     // the settled view, kept by applyView()

function snowPlaces(t) {
  const { high, yaw } = cameraMove(t);
  const start = CONFIG.opening.orbit * DEG;
  const share = start ? clamp01(yaw / start) : 0;     // 1 at the first frame, 0 once home
  const widen = lerp(1, CONFIG.opening.snowSpread, high);
  return [
    { turn: 0, widen, high, opacity: lerp(1, 0.55, share) },
    { turn: start, widen, high, opacity: share },
  ];
}

/* turn a home-view position about the tree and spread it out */
function placeSnow(x, z, place) {
  const s = Math.sin(place.turn), c = Math.cos(place.turn);
  return [(x * c + z * s) * place.widen, (z * c - x * s) * place.widen];
}

/* height at which the point above (x, z) leaves the top of the current frame */
function skyline(x, z) {
  const m = camera.matrixWorld.elements, eye = camera.position;
  const dx = x - eye.x, dz = z - eye.z;
  const k = VIEW.tanHalf * 1.1;
  const up = dx * m[4] + dz * m[6];
  const ahead = -(dx * m[8] + dz * m[10]);
  return eye.y + (k * ahead - up) / Math.max(0.1, m[5] + k * m[9]);
}

/* seen from above, flakes must still enter from outside: raise where they start */
function liftTop(x, z, top, high) {
  if (high <= 0) return top;
  return top + Math.max(0, skyline(x, z) - top) * smoothstep(0, 0.15, high);
}

const SNOW_COUNT = IS_MOBILE ? CONFIG.snow.mobileCount : CONFIG.snow.count;
const snowX = new Float32Array(SNOW_COUNT);
const snowZ = new Float32Array(SNOW_COUNT);
const snowSeed = new Float32Array(SNOW_COUNT);

const snowPush = new Float32Array(SNOW_COUNT * 8);        // one set per copy
const snow = makeSoftPoints(SNOW_COUNT, 1);
snow.renderOrder = 12;
scene.add(snow);
{
  const rnd = mulberry32(CONFIG.seed + 131);
  const p = snow.geometry.attributes.position.array;
  const s = snow.geometry.attributes.aSize.array;
  const a = snow.geometry.attributes.aAlpha.array;
  const c = snow.geometry.attributes.aColor.array;
  for (let i = 0; i < SNOW_COUNT; i++) {
    snowX[i] = (rnd() * 2 - 1) * 2.9;
    snowZ[i] = lerp(-1.7, 1.9, rnd());
    snowSeed[i] = rnd();
    const depth = (snowZ[i] + 1.7) / 3.6;
    s[i] = lerp(2.0, 6.2, Math.pow(depth, 1.3));
    a[i] = lerp(0.55, 0.12, depth);
    const warm = 0.9 + rnd() * 0.1;
    c[i * 3] = 0.80 * warm; c[i * 3 + 1] = 0.88 * warm; c[i * 3 + 2] = 1.0;
    p[i * 3] = snowX[i];
    p[i * 3 + 1] = lerp(3.2, -0.08, snowSeed[i]);
    p[i * 3 + 2] = snowZ[i];
  }
}

const snowTurned = makeSoftPoints(SNOW_COUNT, 0);
snowTurned.renderOrder = 12;
for (const name of ['aSize', 'aAlpha', 'aColor']) snowTurned.geometry.setAttribute(name, snow.geometry.attributes[name]);
scene.add(snowTurned);

function snowDrop(i, t) {
  const fall = fract(snowSeed[i] + t * 0.03);
  return {
    x: snowX[i] * VIEW.snowX + Math.sin(i * 1.7 + t * 0.18) * 0.16,
    y: lerp(VIEW.snowTop, -0.08, fall),
    z: snowZ[i] + Math.cos(i * 2.3 + t * 0.12) * 0.10,
  };
}

/* ---------- large snowflakes ---------- */
const FLAKE = CONFIG.flakes;
const FLAKE_COUNT = IS_MOBILE ? FLAKE.mobileCount : FLAKE.count;

const flakeTexture = (() => {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  g.translate(64, 64);
  g.strokeStyle = '#fff';
  g.lineCap = 'round';
  g.shadowColor = 'rgba(255,255,255,0.9)';
  g.shadowBlur = 6;
  for (let i = 0; i < 6; i++) {
    g.save();
    g.rotate((i * Math.PI) / 3);
    g.lineWidth = 6;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -54); g.stroke();
    g.lineWidth = 4.5;
    for (const [y, len] of [[-22, 17], [-39, 12]]) {
      g.beginPath();
      g.moveTo(-len * 0.78, y - len * 0.62); g.lineTo(0, y); g.lineTo(len * 0.78, y - len * 0.62);
      g.stroke();
    }
    g.restore();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.anisotropy = 4;                                // stays crisp when a flake is seen at a slant
  return tex;
})();

const flakeData = (() => {
  const rnd = mulberry32(CONFIG.seed + 613);
  const range = ([a, b], v) => lerp(a, b, v);
  let orbiters = 0;
  return Array.from({ length: FLAKE_COUNT }, (_, i) => {
    const circles = Math.floor((i + 1) * FLAKE.orbitShare) > orbiters;
    if (circles) orbiters++;
    return {
      circles,
      /* low-discrepancy pairs: even coverage of the frame, no clumps or holes */
      u: fract(0.5 + i * 0.7548776662 + (rnd() - 0.5) * 0.03) * 2 - 1,
      /* how far above the frame it starts, in fall cycles; the circling ones start
         lower so all of them have arrived before the orbit begins */
      lag: fract(0.5 + i * 0.5698402910 + (rnd() - 0.5) * 0.03) * (circles ? 0.55 : 1),
      z: lerp(-1.2, 1.35, rnd()),
      fall: range(FLAKE.fall, rnd()),
      gap: range(FLAKE.gap, rnd()),
      orbit: range(FLAKE.orbitSpeed, rnd()),
      sway: rnd() * TAU,
      size: range(FLAKE.size, Math.pow(rnd(), 2.1)),  // many small, a few large
      soft: i % 5 === 0 ? 1 : 0,                      // every fifth one is a soft puff
      roll: rnd() * TAU,
      rollSpeed: (rnd() < 0.5 ? -1 : 1) * (0.25 + rnd() * 0.75),
    };
  });
})();

const flakeGeometryAttr = new THREE.BufferGeometry();
for (const [name, width] of [['position', 3], ['aSize', 1], ['aAlpha', 1], ['aRoll', 1], ['aSoft', 1]]) {
  const attr = new THREE.BufferAttribute(new Float32Array(FLAKE_COUNT * width), width);
  flakeGeometryAttr.setAttribute(name, attr.setUsage(THREE.DynamicDrawUsage));
}
flakeData.forEach((f, i) => {
  flakeGeometryAttr.attributes.aSize.array[i] = f.size;
  flakeGeometryAttr.attributes.aSoft.array[i] = f.soft;
});
/* every crystal is a flat plate with its own heading and lean, tumbling as it falls:
   [heading, turning speed, lean, flutter phase] */
{
  const rnd = mulberry32(CONFIG.seed + 677);
  const tumble = new Float32Array(FLAKE_COUNT * 4);
  for (let i = 0; i < FLAKE_COUNT; i++) {
    tumble.set([rnd() * TAU, (rnd() < 0.5 ? -1 : 1) * (0.35 + rnd() * 0.85), (rnd() * 2 - 1) * 0.9, rnd() * TAU], i * 4);
  }
  flakeGeometryAttr.setAttribute('aTumble', new THREE.BufferAttribute(tumble, 4));
}

const bigFlakes = new THREE.Points(flakeGeometryAttr, new THREE.ShaderMaterial({
  uniforms: { uMap: { value: flakeTexture }, uTime: U.time, uPixelRatio: U.pixelRatio, uViewScale: U.viewScale, uCamDist: { value: CAM.distance }, uDim: { value: 1 } },
  vertexShader: /* glsl */`
    attribute float aSize, aAlpha, aRoll, aSoft;
    attribute vec4  aTumble;
    uniform float uTime, uPixelRatio, uViewScale, uCamDist, uDim;
    varying float vAlpha, vRoll, vSoft, vFlat;
    varying vec2  vLean;
    void main(){
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      /* which way the plate faces, in the world, then as the camera sees it */
      float heading = aTumble.x + uTime * aTumble.y;
      float lean = aTumble.z + 0.6 * sin(uTime * (0.5 + abs(aTumble.y)) + aTumble.w);
      vec3 normal = mat3(modelViewMatrix) * vec3(sin(heading) * cos(lean), sin(lean), cos(heading) * cos(lean));
      vec3 sight = normalize(-mv.xyz);
      float facing = abs(dot(normal, sight));
      vec2 across = (normal - dot(normal, sight) * sight).xy;
      vLean = length(across) > 0.0001 ? normalize(vec2(across.x, -across.y)) : vec2(1.0, 0.0);
      float crystal = 1.0 - aSoft;                       // soft puffs stay round
      float size = min(96.0 * uViewScale, aSize * (1.0 + 0.14 * crystal) * uViewScale * (uCamDist / max(0.6, -mv.z)));
      /* never a bare line, and the tiny ones keep more body so they do not turn into dashes */
      vFlat = mix(mix(0.55, 0.18, smoothstep(7.0, 26.0, size / uViewScale)), 1.0, facing);
      gl_PointSize = size * uPixelRatio;
      vAlpha = aAlpha * mix(1.0, 0.62 + 0.45 * facing, crystal) * uDim;   // catches more light face on
      vRoll = aRoll; vSoft = aSoft;
    }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D uMap;
    varying float vAlpha, vRoll, vSoft, vFlat;
    varying vec2  vLean;
    void main(){
      vec2 c = gl_PointCoord - 0.5;
      /* undo the foreshortening along the lean, then the spin, to find the spot on the plate */
      vec2 q = c + vLean * dot(c, vLean) * (1.0 / vFlat - 1.0);
      float s = sin(vRoll), k = cos(vRoll);
      vec2 r = mat2(k, -s, s, k) * q + 0.5;
      float crystal = texture2D(uMap, r).a * step(length(q), 0.5);
      float d = length(c) * 2.0;
      float puff = exp(-d * d * 5.0) * 0.52;
      float a = mix(crystal, puff, vSoft) * smoothstep(1.0, 0.8, d) * vAlpha;
      if (a < 0.004) discard;
      gl_FragColor = vec4(0.84, 0.91, 1.0, a);
    }
  `,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthTest: false,
  depthWrite: false,
}));
bigFlakes.frustumCulled = false;
bigFlakes.renderOrder = 13;
scene.add(bigFlakes);
const flakesTurned = new THREE.Points(flakeGeometryAttr.clone(), bigFlakes.material);
flakesTurned.frustumCulled = false;
flakesTurned.renderOrder = 13;
scene.add(flakesTurned);

/* pure function of t. Every flake falls through the camera frame at its own depth;
   the circling ones then ease their radius and angle into an orbit round the tree */
function flakeState(f, t, place) {
  /* negative phase = still above the frame, so every flake enters from outside */
  const travelled = (t + FLAKE.rush * (1 - Math.exp(-Math.max(0, t) / FLAKE.rushDecay))) * f.fall - f.lag;
  const phase = travelled < 0 ? travelled : fract(travelled);
  const dist = CAM.distance - f.z;
  const halfW = VIEW.tanHalf * VIEW.aspect * dist * 1.05;
  const homeTop = CAM.height + Math.tan(VIEW.pitch + VIEW.half) * dist + 0.16;
  const bottom = CAM.height + Math.tan(VIEW.pitch - VIEW.half) * dist - 0.16;
  const fx = VIEW.aimX * (dist / CAM.distance) + f.u * halfW + Math.sin(f.sway + t * 0.9) * 0.10;
  const fz = f.z + Math.cos(f.sway * 1.7 + t * 0.7) * 0.08;
  const w = f.circles ? smoothstep(FLAKE.orbit[0], FLAKE.orbit[1], t) : 0;

  const ringY = lerp(VIEW.ringTop, -0.04, phase);
  const around = (1 - clamp01(ringY / TREE.H)) * TREE.R * 1.1 + f.gap * VIEW.spread;
  const radius = lerp(Math.hypot(fx, fz), around, w);
  const angle = Math.atan2(fz, fx) - (f.circles ? spinAngle(t) * f.orbit : 0);  // same direction as the tree
  const z = Math.sin(angle) * radius;

  const near = clamp01((f.z + 1.2) / 2.55);
  const front = smoothstep(-0.7, 0.45, z);
  const landing = 1 - smoothstep(0.93, 1.0, phase) * clamp01(w * 4);  // circling flakes settle on the ice
  const [wx, wz] = placeSnow(Math.cos(angle) * radius, z, place);
  const top = liftTop(wx, wz, homeTop, place.high);
  return {
    x: wx,
    y: lerp(lerp(top, bottom, phase), ringY, w),
    z: wz,
    alpha: landing * lerp(lerp(0.42, 0.70, near), lerp(0.20, 0.80, front), w),
    roll: f.roll + t * f.rollSpeed,
  };
}

const flakePush = new Float32Array(FLAKE_COUNT * 8);      // one set per copy

const zoneVec = new THREE.Vector3();
function screenOf(x, y, z) {
  zoneVec.set(x, y, z).project(camera);
  return { u: zoneVec.x * 0.5 + 0.5, v: zoneVec.y * 0.5 + 0.5 };
}

/* areas the flakes should not cover, in frame fractions; weight 0..1 */
function clearZones(t) {
  const zones = [];
  const planeH = 2 * VIEW.tanHalf;
  const planeW = planeH * VIEW.aspect;
  const rect = (mesh, weight, sx, sy) => { if (!mesh) return;
    if (weight < 0.02) return;
    zones.push({ u: mesh.position.x / planeW + 0.5, v: mesh.position.y / planeH + 0.5,
      hu: (mesh.scale.x / planeW / 2) * sx, hv: (mesh.scale.y / planeH / 2) * sy, weight });
  };
  const star = screenOf(0, TREE.H, 0);
  zones.push({ u: star.u, v: star.v, hu: 0.045 / VIEW.aspect, hv: 0.045, weight: smoothstep(TL.grow - 0.2, TL.grow + 0.4, t) });
  return zones;
}

function coverage(zones, u, v) {
  let most = 0;
  for (const z of zones) {
    const du = Math.max(0, Math.abs(u - z.u) - z.hu) * VIEW.aspect;
    const dv = Math.max(0, Math.abs(v - z.v) - z.hv);
    most = Math.max(most, z.weight * (1 - smoothstep(0, 0.07, Math.hypot(du, dv))));
  }
  return most;
}

function updateFlakes(t) {
  const zones = clearZones(t);
  const places = snowPlaces(t);
  [bigFlakes, flakesTurned].forEach((points, copy) => {
    const place = places[copy];
    points.visible = place.opacity > 0.003;
    if (!points.visible) return;
    const a = points.geometry.attributes;
    for (let i = 0; i < FLAKE_COUNT; i++) {
      const f = flakeState(flakeData[i], t, place);
      const p = nudge(flakePush, copy * FLAKE_COUNT + i, f.x, f.y, f.z);
      a.position.array[i * 3] = p.x;
      a.position.array[i * 3 + 1] = p.y;
      a.position.array[i * 3 + 2] = p.z;
      const at = screenOf(p.x, p.y, p.z);
      a.aAlpha.array[i] = f.alpha * place.opacity * (1 - FLAKE.avoid * coverage(zones, at.u, at.v));
      a.aRoll.array[i] = f.roll;
    }
    a.position.needsUpdate = a.aAlpha.needsUpdate = a.aRoll.needsUpdate = true;
  });
}

/* ---------- ground ripples ---------- */
const RIPPLE_RINGS = CONFIG.ripples.rings;
const RIPPLE_PER = CONFIG.ripples.perRing;
const RIPPLE_COUNT = RIPPLE_RINGS * RIPPLE_PER;
const ripple = makeSoftPoints(RIPPLE_COUNT, 1);
ripple.renderOrder = 2;
scene.add(ripple);
{
  const c = ripple.geometry.attributes.aColor.array;
  const s = ripple.geometry.attributes.aSize.array;
  for (let i = 0; i < RIPPLE_COUNT; i++) {
    const ring = Math.floor(i / RIPPLE_PER);
    const fade = 1 - ring / RIPPLE_RINGS;
    c[i * 3] = 0.32; c[i * 3 + 1] = 0.62; c[i * 3 + 2] = 1.0;
    s[i] = 3.0 + fade * 2.0;
  }
}

function ripplePoint(ring, index, t) {
  const phase = fract(t * 0.055 + ring / RIPPLE_RINGS);
  const radius = 0.10 + phase * 1.62;
  const a = (index / RIPPLE_PER) * TAU + ring * 0.21;
  return {
    x: Math.cos(a) * radius,
    z: Math.sin(a) * radius * 0.88,
    alpha: Math.pow(1 - phase, 2.2) * 0.85,
  };
}

/* ---------- golden dust rings on the ice ---------- */
const DUST = CONFIG.dust;
const dustPoints = (() => {
  const count = IS_MOBILE ? DUST.mobileCount : DUST.count;
  const rnd = mulberry32(CONFIG.seed + 977);
  const position = new Float32Array(count * 3);
  const color = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const bright = new Float32Array(count);
  const seed = new Float32Array(count);
  const tones = [new THREE.Color(CONFIG.colors.gold), new THREE.Color('#e8a04c'), new THREE.Color('#ffe9c4'), new THREE.Color('#f3c1cf')];
  for (let i = 0; i < count; i++) {
    let r = DUST.inner + (DUST.outer - DUST.inner) * Math.pow(rnd(), 1.25);
    let angle = rnd() * TAU;
    const ringed = rnd() < 0.68;
    if (ringed) {
      const ring = Math.round((r - DUST.inner) / DUST.ringGap);
      r = DUST.inner + ring * DUST.ringGap + (rnd() - rnd()) * DUST.ringGap * 0.22;
      /* uneven arcs along each ring, so the turning can be seen */
      for (let k = 0; k < 3 && rnd() > 0.55 + 0.45 * Math.sin(angle * (2 + (ring % 3)) + ring * 2.4); k++) angle = rnd() * TAU;
    }
    position[i * 3] = Math.cos(angle) * r;
    position[i * 3 + 1] = 0.004 + rnd() * rnd() * 0.05;
    position[i * 3 + 2] = Math.sin(angle) * r;
    const tone = tones[rnd() < 0.5 ? 0 : 1 + Math.floor(rnd() * 3)];
    tone.toArray(color, i * 3);
    const glint = rnd() > 0.975;
    size[i] = glint ? 5.0 + rnd() * 3.4 : 2.0 + rnd() * 2.6;
    const fade = Math.exp(-Math.pow(r / 4.2, 2.6)) * smoothstep(DUST.inner - 0.05, DUST.inner + 0.35, r);
    bright[i] = fade * (glint ? 1.7 : 0.62 + rnd() * 0.68) * (ringed ? 1.0 : 0.7);
    seed[i] = rnd() * TAU;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aBright', new THREE.BufferAttribute(bright, 1));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: U.time, uPixelRatio: U.pixelRatio, uViewScale: U.viewScale, uOpacity: { value: 0 } },
    vertexShader: /* glsl */`
      attribute vec3  aColor;
      attribute float aSize, aBright, aSeed;
      uniform float uTime, uPixelRatio, uViewScale, uOpacity;
      varying vec3  vColor;
      varying float vAlpha;
      void main(){
        vec4 world = modelMatrix * vec4(position, 1.0);
        vec4 mv = viewMatrix * world;
        gl_Position = projectionMatrix * mv;
        float d = max(0.05, -mv.z);
        float wanted = aSize * uViewScale * (4.6 / d);
        gl_PointSize = clamp(wanted, 1.3, 11.0 * uViewScale + 1.3) * uPixelRatio;
        float twinkle = 0.62 + 0.38 * pow(0.5 + 0.5 * sin(aSeed * 7.0 + uTime * 1.7), 4.0);
        /* seen almost edge-on the rings pile up, so they dim toward a low viewpoint */
        float steep = abs(normalize(world.xyz - cameraPosition).y);
        float graze = mix(0.30, 1.0, smoothstep(0.08, 0.36, steep));
        float close = smoothstep(0.7, 2.2, d);
        vAlpha = aBright * twinkle * graze * close * uOpacity * min(1.0, wanted / 1.3);
        vColor = aColor;
      }
    `,
    fragmentShader: SOFT_POINTS_FRAGMENT,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 2;
  return points;
})();
scene.add(dustPoints);

/* ---------- spark burst at the crown ---------- */
const SPARK_COUNT = CONFIG.sparks;
const sparkAngle = new Float32Array(SPARK_COUNT);
const sparkSpeed = new Float32Array(SPARK_COUNT);
const sparks = makeSoftPoints(SPARK_COUNT, 1);
sparks.renderOrder = 11;
scene.add(sparks);
{
  const rnd = mulberry32(CONFIG.seed + 401);
  const c = sparks.geometry.attributes.aColor.array;
  const s = sparks.geometry.attributes.aSize.array;
  for (let i = 0; i < SPARK_COUNT; i++) {
    sparkAngle[i] = (i / SPARK_COUNT) * TAU + (rnd() - 0.5) * 0.10;
    sparkSpeed[i] = 0.38 + rnd() * 0.20;
    c[i * 3] = 1.0; c[i * 3 + 1] = 0.90; c[i * 3 + 2] = 0.72;
    s[i] = 3.4 + rnd() * 2.4;
  }
}

function sparkPoint(i, age) {
  const reach = 1 - Math.exp(-1.6 * age);
  return {
    x: Math.cos(sparkAngle[i]) * sparkSpeed[i] * reach,
    y: Math.sin(sparkAngle[i]) * sparkSpeed[i] * reach - 0.14 * age * age,
  };
}

/* ---------- comet trail during the flight ---------- */
const TRAIL_COUNT = 460;
const trail = makeSoftPoints(TRAIL_COUNT, 1);
trail.renderOrder = 10;
scene.add(trail);
{
  const c = trail.geometry.attributes.aColor.array;
  const s = trail.geometry.attributes.aSize.array;
  for (let i = 0; i < TRAIL_COUNT; i++) {
    const f = 1 - i / TRAIL_COUNT;
    c[i * 3] = 0.80; c[i * 3 + 1] = 0.90; c[i * 3 + 2] = 1.0;
    s[i] = 1.6 + f * 5.0;
  }
}

/* =====================================================================
   FIREWORKS — screen-space particles behind the scene. The scheduled show is a pure
   function of t; shells launched by tapping exist only in the live loop.
   ===================================================================== */
const FW = CONFIG.fireworks;
const FIN = { start: 1e9, every: 1e9, rise: 0, form: 0, hold: 0, fade: 0, points: 0, mobilePoints: 0 };
const FW_SPARKS = IS_MOBILE ? FW.mobileSparks : FW.sparks;
const FW_TRAIL = IS_MOBILE ? FW.mobileTrail : FW.trail;
const FW_ROCKET = 14;                                     // samples in a rising trail
const FW_PER_SHELL = FW_SPARKS * FW_TRAIL + FW_ROCKET + 1;
const FW_SLOTS = Math.ceil((FW.rise + FW.life) / (FW.interval * 0.7)) + 1;
const USER_SLOTS = 5;
const FIRE_WARM = new THREE.Color('#ffd9a0');
const FIRE_FLASH = new THREE.Color('#fff4e0');

const shells = (() => {
  const rnd = mulberry32(CONFIG.seed + 900);
  return Array.from({ length: 32 }, (_, k) => {
    const pick = Math.floor(rnd() * FW.colors.length);
    const kind = ['peony', 'peony', 'chrysanthemum', 'willow'][Math.floor(rnd() * 4)];
    return {
      side: k % 2,                                        // alternate left and right of the tree
      across: rnd(), up: rnd(), size: rnd(),
      kind,
      main: new THREE.Color(kind === 'willow' ? FW.colors[0] : FW.colors[pick]),
      inner: new THREE.Color(FW.colors[(pick + 2) % FW.colors.length]),
      roll: rnd() * TAU,
      drift: (rnd() - 0.5) * 0.08,
      jitter: (rnd() - 0.5) * 0.3,
    };
  });
})();

/* one shared burst pattern: points spread evenly over a sphere, with uneven speeds */
const sparkDirs = (() => {
  const rnd = mulberry32(CONFIG.seed + 901);
  return Array.from({ length: FW_SPARKS }, (_, i) => {
    const z = 1 - 2 * (i + 0.5) / FW_SPARKS;
    const r = Math.sqrt(1 - z * z);
    const a = i * 2.399963;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r, speed: 0.72 + 0.28 * rnd(), seed: rnd() * TAU };
  });
})();

/* an opening volley of three, then a steady rhythm */
function launchTime(k) {
  const base = k < 3 ? k * 0.42 : 1.7 + (k - 3) * FW.interval;
  return FW.start + base + (k > 0 ? shells[k % shells.length].jitter : 0);
}

/* scheduled shells step aside while the finale is on screen */
function isQuiet(at) {
  const from = FIN.start - 0.9;
  return at >= from && (at - from) % FIN.every < 4.2;
}

function makeFireGeometry(count) {
  const geometry = new THREE.BufferGeometry();
  for (const [name, width] of [['position', 3], ['aColor', 3], ['aSize', 1], ['aAlpha', 1]]) {
    const attr = new THREE.BufferAttribute(new Float32Array(count * width), width);
    geometry.setAttribute(name, attr.setUsage(THREE.DynamicDrawUsage));
  }
  return geometry;
}

function firePoints(geometry, opacity) {
  const points = new THREE.Points(geometry, new THREE.ShaderMaterial({
    uniforms: { uPixelRatio: U.pixelRatio, uViewScale: U.viewScale, uOpacity: { value: opacity }, uBoost: { value: FW.brightness } },
    vertexShader: /* glsl */`
      attribute vec3 aColor;
      attribute float aSize, aAlpha;
      uniform float uPixelRatio, uViewScale, uOpacity, uBoost;
      varying vec3 vColor;
      varying float vAlpha;
      void main(){
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * uPixelRatio * uViewScale;
        vColor = aColor * uBoost;
        vAlpha = aAlpha * uOpacity;
      }
    `,
    fragmentShader: SOFT_POINTS_FRAGMENT,
    transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false,
  }));
  points.frustumCulled = false;
  points.renderOrder = -50;                               // first thing after the sky
  camera.add(points);
  return points;
}

/* writes particles given in frame fractions: u 0..1 across, v 0..1 up */
function fireWriter(geometry) {
  const a = geometry.attributes;
  const planeH = 2 * VIEW.tanHalf;
  const planeW = planeH * VIEW.aspect;
  const horizon = VIEW.horizon;
  let n = 0;
  return {
    put(u, v, color, size, alpha) {
      a.position.array[n * 3] = (u - 0.5) * planeW;
      a.position.array[n * 3 + 1] = (v - 0.5) * planeH;
      a.position.array[n * 3 + 2] = -1;
      a.aColor.array[n * 3] = color.r; a.aColor.array[n * 3 + 1] = color.g; a.aColor.array[n * 3 + 2] = color.b;
      a.aSize.array[n] = size;
      a.aAlpha.array[n] = alpha * smoothstep(horizon + 0.012, horizon + 0.07, v);  // sink behind the ridge
      n++;
    },
    skip(count) { for (let i = 0; i < count; i++) a.aAlpha.array[n++] = 0; },
    done() { a.position.needsUpdate = a.aColor.needsUpdate = a.aSize.needsUpdate = a.aAlpha.needsUpdate = true; },
  };
}

/* the copy on the ice: flipped about the horizon and squashed */
function placeMirror(points) {
  points.scale.y = -0.75;
  points.position.y = 2 * VIEW.tanHalf * (1.75 * VIEW.horizon - 0.875);
}

const fireGeometry = makeFireGeometry((FW_SLOTS + USER_SLOTS) * FW_PER_SHELL);
const fireworks = firePoints(fireGeometry, 1);
const fireMirror = firePoints(fireGeometry, FW.reflection);

const userShells = [];
let userCount = 0;

function drawShell(out, s, u, v, R, age, rise, t) {
  /* rising rocket */
  for (let j = 0; j < FW_ROCKET; j++) {
    const q = (age - j * 0.028) / rise;
    const live = q > 0 && q < 1;
    const e = easeOut(clamp01(q));
    out.put(u + s.drift * (1 - e), lerp(VIEW.horizon + 0.02, v, e), FIRE_WARM,
      4.6 - j * 0.24, live ? Math.pow(1 - j / FW_ROCKET, 1.7) * 0.8 : 0);
  }

  const b = age - rise;                                   // time since the burst
  out.put(u, v, FIRE_FLASH, 46, b >= 0 && b < 0.22 ? 0.55 * (1 - b / 0.22) : 0);

  const willow = s.kind === 'willow';
  const cr = Math.cos(s.roll), sr = Math.sin(s.roll);
  for (let i = 0; i < FW_SPARKS; i++) {
    if (QUALITY.level >= 2 && i % 2) { out.skip(FW_TRAIL); continue; }
    const d = sparkDirs[i];
    let speed = d.speed;
    const rx = d.x * cr - d.y * sr, ry = d.x * sr + d.y * cr;
    const color = s.kind === 'peony' && i % 3 === 0 ? s.inner : s.main;
    if (s.kind === 'peony' && i % 3 === 0) speed *= 0.62;
    const gap = willow ? 0.042 : s.kind === 'chrysanthemum' ? 0.022 : 0.015;   // streak length
    for (let j = 0; j < FW_TRAIL; j++) {
      const at = b - j * gap;
      let alpha = 0, pu = u, pv = v;
      if (at > 0 && b < FW.life) {
        const reach = 1 - Math.exp(-(willow ? 2.2 : 3.4) * at);
        pu = u + (rx * speed * R * reach) / VIEW.aspect;
        pv = v + ry * speed * R * reach - R * (willow ? 0.24 : 0.10) * at * at;
        const left = 1 - b / FW.life;
        const crackle = left < 0.45 ? 0.55 + 0.45 * Math.sin(d.seed * 7 + t * 28) : 1;
        alpha = Math.pow(left, 0.85) * crackle * Math.pow(1 - j / FW_TRAIL, 1.2);
      }
      out.put(pu, pv, color, 7.4 * (1 - 0.65 * j / FW_TRAIL), alpha);
    }
  }
}

let FIRE_CUTOFF = Infinity;
function updateFireworks(t) {
  const tall = VIEW.aspect < 1;
  const sizeScale = tall ? clamp(VIEW.aspect * 1.5, 0.55, 1) : 1;
  const out = fireWriter(fireGeometry);

  /* newest shell already launched, then walk back through the slots */
  let newest = -1;
  if (t >= FW.start) {
    newest = t < FW.start + 1.7 ? 2 : 3 + Math.floor((t - FW.start - 1.7) / FW.interval);
    while (newest >= 0 && launchTime(newest) > t) newest--;
    while (newest >= 0 && launchTime(newest) > FIRE_CUTOFF) newest--;
  }
  for (let slot = 0; slot < FW_SLOTS; slot++) {
    const k = newest - slot;
    const age = k >= 0 ? t - launchTime(k) : -1;
    if (age < 0 || age > FW.rise + FW.life || isQuiet(launchTime(k))) { out.skip(FW_PER_SHELL); continue; }
    const s = shells[k % shells.length];
    const edge = tall ? lerp(0.13, 0.34, s.across) : lerp(0.08, 0.30, s.across);
    drawShell(out, s, s.side ? 1 - edge : edge, tall ? lerp(0.74, 0.90, s.up) : lerp(0.64, 0.85, s.up),
      lerp(FW.radius[0], FW.radius[1], s.size) * sizeScale, age, FW.rise, t);
  }

  for (let slot = 0; slot < USER_SLOTS; slot++) {
    const shot = userShells[slot];
    const age = shot ? t - shot.at : -1;
    if (pointerDt <= 0 || age < 0 || age > 0.45 + FW.life) { out.skip(FW_PER_SHELL); continue; }
    const s = shells[(shot.id * 7 + 3) % shells.length];
    drawShell(out, s, shot.u, shot.v, lerp(FW.radius[0], FW.radius[1], s.size) * sizeScale, age, 0.45, t);
  }
  out.done();
  placeMirror(fireMirror);
}


/* =====================================================================
   TIMELINE — pure functions of t
   ===================================================================== */
function spinAngle(t) {
  const a = CONFIG.spin.rampStart;
  const b = CONFIG.spin.rampEnd;
  const w = TAU / CONFIG.spin.period;
  if (t <= a) return 0;
  if (t < b) {
    const u = (t - a) / (b - a);
    return w * (b - a) * (u * u * u - 0.5 * u * u * u * u);
  }
  return w * (b - a) * 0.5 + w * (t - b);
}

/* opening camera move: high = 1 at the starting height, 0 at home; yaw = angle still to travel */
function cameraMove(t) {
  if (OPTIONS.openingMove === false) return { high: 0, yaw: 0 };
  const M = CONFIG.opening;
  const u = clamp01((t - M.descend[0]) / (M.descend[1] - M.descend[0]));
  const high = 1 - u * u * u * (u * (u * 6 - 15) + 10);
  const yaw = M.orbit * DEG * Math.pow(1 - clamp01(t / M.descend[1]), M.ease);
  return { high, yaw };
}

function hermite(u, m0, m1) {
  const u2 = u * u, u3 = u2 * u;
  return m0 * (u3 - 2 * u2 + u) + (3 * u2 - 2 * u3) + m1 * (u3 - u2);
}

const FLIGHT_END_SLOPE = 1.5;

function growthProgress(t) {
  const a = TL.flight;
  const b = TL.grow;
  if (t <= a) return 0;
  if (t >= b) return 1;
  /* leave the foot at the same speed the flight arrives with */
  const footR = TREE.R * 1.09 + 0.02;
  const arrive = 3 * FLIGHT.end.distanceTo(FLIGHT.c2) * FLIGHT_END_SLOPE / (TL.flight - TL.intro);
  const m0 = arrive / (footR * TAU * CONFIG.tree.spiralTurns) * (b - a);
  return hermite((t - a) / (b - a), m0, 0);
}

const FLIGHT = {
  start: new THREE.Vector3(0.03, 0.50, -2.70),
  c1: new THREE.Vector3(-0.78, 0.62, -2.45),
  c2: new THREE.Vector3(-1.05, 0.07, -0.80),
  end: spiralPoint(0).clone(),
};

function flightPoint(u, target = new THREE.Vector3()) {
  const s = FLIGHT.start, a = FLIGHT.c1, b = FLIGHT.c2, e = FLIGHT.end;
  const v = 1 - u;
  return target.set(
    v * v * v * s.x + 3 * v * v * u * a.x + 3 * v * u * u * b.x + u * u * u * e.x,
    v * v * v * s.y + 3 * v * v * u * a.y + 3 * v * u * u * b.y + u * u * u * e.y,
    v * v * v * s.z + 3 * v * v * u * a.z + 3 * v * u * u * b.z + u * u * u * e.z
  );
}

const STAR_TOP = new THREE.Vector3(0, TREE.H - 0.012, 0);
const BURST_CENTER = STAR_TOP.clone();

const UP = new THREE.Vector3(0, 1, 0);

function starPath(t, target) {
  /* the approach is laid out as the circling camera sees it, easing into the tree's own space */
  if (t <= TL.intro) return target.copy(FLIGHT.start).applyAxisAngle(UP, cameraMove(t).yaw);
  if (t < TL.flight) {
    flightPoint(hermite((t - TL.intro) / (TL.flight - TL.intro), 0, FLIGHT_END_SLOPE), target);
    return target.applyAxisAngle(UP, cameraMove(t).yaw * (1 - smoothstep(TL.intro, TL.flight, t)));
  }
  if (t < TL.grow) return spiralPoint(growthProgress(t), target);
  return spiralPoint(1, target).lerp(STAR_TOP, smoothstep(TL.grow, TL.grow + 0.45, t));
}

/* =====================================================================
   UPDATERS
   ===================================================================== */
const tmpVec = new THREE.Vector3();

function updateStar(t) {
  let scale, burst;

  if (t < TL.intro) {
    const tw = twinkle(2.1, t * 2.4);
    scale = 0.66 * (0.94 + 0.10 * tw);
    burst = 0.10 + 0.08 * tw;
  } else if (t < TL.flight) {
    scale = lerp(0.66, 0.72, easeOut((t - TL.intro) / (TL.flight - TL.intro)));
    burst = 0.14;
  } else if (t < TL.grow) {
    scale = 0.60 + 0.08 * Math.sin(t * 2.2);
    burst = 0.20;
  } else {
    const settle = smoothstep(TL.grow, TL.grow + 0.45, t);
    const pop = Math.sin(clamp01((t - TL.grow) / 0.9) * Math.PI);
    scale = 0.68 + 0.32 * settle + pop * 0.30;
    burst = smoothstep(TL.grow, TL.grow + 0.42, t);
  }

  starPath(t, starGroup.position);
  starGroup.scale.setScalar(scale);
  starMesh.material.uniforms.uBright.value = 0.82 + burst * 0.24 + 0.05 * Math.sin(t * 2.1);
  starGlowMaterial.uniforms.uBurst.value = burst;
  starGlowMaterial.uniforms.uOpacity.value = 1;
}

function updateSparks(t) {
  const age = t - TL.grow;
  const p = sparks.geometry.attributes.position.array;
  const a = sparks.geometry.attributes.aAlpha.array;
  const alive = age >= 0 && age <= 1.5;
  for (let i = 0; i < SPARK_COUNT; i++) {
    if (!alive) { a[i] = 0; continue; }
    const s = sparkPoint(i, age);
    p[i * 3] = BURST_CENTER.x + s.x;
    p[i * 3 + 1] = BURST_CENTER.y + s.y;
    p[i * 3 + 2] = BURST_CENTER.z;
    a[i] = Math.pow(1 - age / 1.5, 1.7) * smoothstep(0.0, 0.18, age);
  }
  sparks.geometry.attributes.position.needsUpdate = true;
  sparks.geometry.attributes.aAlpha.needsUpdate = true;
}

function updateSnow(t) {
  const places = snowPlaces(t);
  [snow, snowTurned].forEach((points, copy) => {
    const place = places[copy];
    points.visible = place.opacity > 0.003;
    if (!points.visible) return;
    points.material.uniforms.uOpacity.value = place.opacity * bgSnowNow;
    const out = points.geometry.attributes.position.array;
    for (let i = 0; i < SNOW_COUNT; i++) {
      const d = snowDrop(i, t);
      const [wx, wz] = placeSnow(d.x, d.z, place);
      const aloft = (d.y + 0.08) / (VIEW.snowTop + 0.08);          // 1 at the top of the fall
      const y = d.y + (liftTop(wx, wz, VIEW.snowTop, place.high) - VIEW.snowTop) * aloft;
      const p = nudge(snowPush, copy * SNOW_COUNT + i, wx, y, wz);
      out[i * 3] = p.x;
      out[i * 3 + 1] = p.y;
      out[i * 3 + 2] = p.z;
    }
    points.geometry.attributes.position.needsUpdate = true;
  });
}

function updateRipples(t) {
  const p = ripple.geometry.attributes.position.array;
  const a = ripple.geometry.attributes.aAlpha.array;
  const base = smoothstep(TL.flight - 0.4, TL.flight + 1.4, t);
  for (let ring = 0; ring < RIPPLE_RINGS; ring++) {
    for (let i = 0; i < RIPPLE_PER; i++) {
      const idx = ring * RIPPLE_PER + i;
      const rp = ripplePoint(ring, i, t);
      p[idx * 3] = rp.x;
      p[idx * 3 + 1] = 0.006;
      p[idx * 3 + 2] = rp.z;
      const back = 0.22 + 0.78 * smoothstep(-1.3, 0.1, rp.z);
      a[idx] = rp.alpha * base * back;
    }
  }
  ripple.geometry.attributes.position.needsUpdate = true;
  ripple.geometry.attributes.aAlpha.needsUpdate = true;
}

function updateTrail(t) {
  const p = trail.geometry.attributes.position.array;
  const a = trail.geometry.attributes.aAlpha.array;
  const end = TL.grow + 0.4;
  trail.visible = t > TL.intro && t < end;
  if (!trail.visible) return;
  const fade = 1 - smoothstep(TL.grow, end, t);
  for (let i = 0; i < TRAIL_COUNT; i++) {
    const tt = t - i * 0.0011;
    const pt = starPath(tt, tmpVec);
    p[i * 3] = pt.x;
    p[i * 3 + 1] = pt.y;
    p[i * 3 + 2] = pt.z;
    a[i] = tt > TL.intro ? Math.pow(1 - i / TRAIL_COUNT, 1.6) * 0.24 * fade : 0;
  }
  trail.geometry.attributes.position.needsUpdate = true;
  trail.geometry.attributes.aAlpha.needsUpdate = true;
}

const BEAD_COUNT = 3;
const beadPoints = makeSoftPoints(BEAD_COUNT, 1);
beadPoints.renderOrder = 7;
treeGroup.add(beadPoints);
{
  const c = beadPoints.geometry.attributes.aColor.array;
  const s = beadPoints.geometry.attributes.aSize.array;
  for (let i = 0; i < BEAD_COUNT; i++) {
    c[i * 3] = 0.92; c[i * 3 + 1] = 0.97; c[i * 3 + 2] = 1.0;
    s[i] = 9 + i * 2;
  }
}

function updateBeads(t) {
  const on = smoothstep(TL.reveal - 0.4, TL.reveal + 0.6, t);
  const p = beadPoints.geometry.attributes.position.array;
  const a = beadPoints.geometry.attributes.aAlpha.array;
  for (let i = 0; i < BEAD_COUNT; i++) {
    const h = fract(t * 0.042 + i / BEAD_COUNT);
    spiralPoint(h, tmpVec);
    p[i * 3] = tmpVec.x;
    p[i * 3 + 1] = tmpVec.y;
    p[i * 3 + 2] = tmpVec.z;
    const pulse = 0.6 + 0.4 * twinkle(i * 2.3 + 1.0, t * 3.0);
    a[i] = on * pulse;
  }
  beadPoints.geometry.attributes.position.needsUpdate = true;
  beadPoints.geometry.attributes.aAlpha.needsUpdate = true;
}


const homeTurn = new THREE.Quaternion();
const footVec = new THREE.Vector3();

/* place the camera for time t; once the opening is over this is exactly the home view */
function applyCamera(t) {
  const { high, yaw } = cameraMove(t);
  const M = CONFIG.opening;
  const homeRise = Math.atan2(CAM.height, CAM.distance);
  const reach = Math.hypot(CAM.distance, CAM.height) * Math.pow(lerp(M.zoom[0], M.zoom[1], VIEW.portrait), high);
  const rise = lerp(homeRise, M.elevation * DEG, high);
  const footV = lerp(M.treeFoot[0], M.treeFoot[1], VIEW.portrait);
  /* the framing is set by where the foot of the tree sits, so it glides evenly down the screen */
  const below = lerp(homeRise + VIEW.pitch, Math.atan((0.5 - footV) * 2 * VIEW.tanHalf), high);
  const pitch = below - rise;
  const back = reach * Math.cos(rise);
  const height = reach * Math.sin(rise);
  const aim = VIEW.aimX * (1 - high);

  camera.position.set(Math.sin(yaw) * back, height, Math.cos(yaw) * back);
  camera.lookAt(Math.cos(yaw) * aim, height + Math.tan(pitch) * back, -Math.sin(yaw) * aim);
  camera.updateMatrixWorld();

  starGroup.quaternion.copy(homeTurn.copy(homeCamera.quaternion).invert()).premultiply(camera.quaternion);
  ripple.rotation.y = yaw;

  /* the tree shaders shade front and back around this depth */
  const depth = (view) => -footVec.set(0, TREE.H * 0.45, 0).applyMatrix4(view.matrixWorldInverse).z;
  const camDist = CAM.distance + depth(camera) - depth(homeCamera);
  for (const m of [treeMaterial, treeHaloMaterial, spiralMaterial]) m.uniforms.uCamDist.value = camDist;

  const u = backdropMaterial.uniforms;
  const horizon = 0.5 - 0.5 * (Math.tan(pitch) / VIEW.tanHalf);
  u.uHorizon.value = horizon;
  u.uLift.value = horizon - VIEW.horizon;
  u.uHigh.value = high;
  u.uPan.value = -yaw / (2 * Math.atan(VIEW.tanHalf * VIEW.aspect));
  u.uGlowX.value = VIEW.glowX * (reach / Math.hypot(CAM.distance, CAM.height));
  footVec.set(0, 0.02, 0).project(camera);
  u.uTreeBase.value.set(footVec.x * 0.5 + 0.5, footVec.y * 0.5 + 0.5);
}

function bakeBackdrop() {
  const { target } = bake;
  const w = composer.readBuffer.width, h = composer.readBuffer.height;
  const bw = Math.max(2, Math.round(w * bgBakeScale));
  const bh = Math.max(2, Math.round(h * bgBakeScale));
  if (target.width !== bw || target.height !== bh) { target.setSize(bw, bh); bake.key = ''; }
  const u = backdropMaterial.uniforms;
  const key = [u.uHorizon, u.uPan, u.uLift, u.uHigh, u.uSkySpan, u.uTreeGlow, u.uAspect, u.uWide, u.uGlowX,
    u.uAuroraAmt, u.uRidgeAmt, u.uWaterAmt, u.uWarmAmt, u.uMoonAmt, u.uStarAmt, u.uFireAmt,
    u.uTint.value.r, u.uTint.value.g, u.uTint.value.b,
    u.uGroundCol.value.r, u.uGroundCol.value.g, u.uGroundCol.value.b,
    u.uMoonPos.value.x, u.uMoonPos.value.y,
    u.uMoonCol.value.r, u.uMoonCol.value.g, u.uMoonCol.value.b,
    u.uNewSceneWeights.value.x, u.uNewSceneWeights.value.y, u.uNewSceneWeights.value.z]
    .map((x) => x.value).concat(u.uTreeBase.value.x, u.uTreeBase.value.y, w, h, bw, bh).join();
  /* outside the live loop (stills, export) every frame is drawn whole, so it can be reproduced */
  const whole = pointerDt <= 0 || key !== bake.key;
  bake.key = key;
  target.scissorTest = !whole;
  if (!whole) {
    bake.strip = (bake.strip + 1) % 3;
    const low = Math.floor((bh * bake.strip) / 3);
    target.scissor.set(0, low, bw, Math.floor((bh * (bake.strip + 1)) / 3) - low);
  }
  renderer.setRenderTarget(target);
  renderer.render(bake.scene, camera);
  renderer.setRenderTarget(null);
}

/* =====================================================================
   LAYOUT
   ===================================================================== */
/* recompose camera, backdrop and overlays for a frame of this aspect.
   At 16:9 every value equals the original desktop composition. */
function applyView(aspect) {
  const D = CAM.distance;
  const portrait = 1 - smoothstep(0.7, 1.4, aspect);
  const tanHalf = Math.max(BASE_TAN * lerp(1, 1.25, portrait), CAM.fitHalfWidth / (D * aspect));
  const half = Math.atan(tanHalf);
  const horizon = lerp(OPTIONS.desktopHorizon != null ? OPTIONS.desktopHorizon : HORIZON_UV, OPTIONS.portraitHorizon != null ? OPTIONS.portraitHorizon : 0.372, portrait);
  const pitch = Math.atan((0.5 - horizon) * 2 * tanHalf);
  const aimX = CAM.aimX * smoothstep(1.0, ASPECT, aspect);
  const topAt = (dist) => CAM.height + Math.tan(pitch + half) * dist;
  Object.assign(VIEW, {
    aspect, tanHalf, half, pitch, aimX, portrait, horizon,
    spread: clamp(aspect, 0.45, 1),
    snowX: Math.min(1, (tanHalf * aspect) / (BASE_TAN * ASPECT)),
    snowTop: Math.max(3.2, topAt(D + 1.7) + 0.1),
    ringTop: Math.max(3.0, topAt(D + 1.0) + 0.1),
  });

  camera.fov = (2 * half) / DEG;
  camera.aspect = aspect;
  camera.position.set(0, CAM.height, D);
  camera.lookAt(aimX, CAM.height + Math.tan(pitch) * D, 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  homeCamera.copy(camera, false);

  const u = backdropMaterial.uniforms;
  u.uAspect.value = aspect;
  u.uHorizon.value = horizon;
  u.uWide.value = Math.min(1, lerp(1, aspect / ASPECT, 0.6));
  VIEW.glowX = Math.min(1, aspect / ASPECT) * (tanHalf / BASE_TAN);
  u.uSkySpan.value = 1 - horizon;

}

function sizeBuffers(w, h, dpr) {
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  composer.setPixelRatio(dpr);
  composer.setSize(w, h);
  U.pixelRatio.value = dpr;
  /* a wider lens draws the world smaller, so point sprites shrink with it */
  U.viewScale.value = clamp((h / 900) * (BASE_TAN / VIEW.tanHalf), 0.34, 1.3);
  backdropMaterial.uniforms.uRes.value.set(w * dpr, h * dpr);
}

function pixelRatioNow() {
  return [BASE_DPR, Math.min(BASE_DPR, 1.25), Math.min(BASE_DPR, 1)][QUALITY.level];
}

/* draw fewer particles at lower quality steps */
function setDrawRanges() {
  const share = [1, 0.75, 0.55][QUALITY.level];
  for (const points of [tree, snow, snowTurned, bigFlakes, flakesTurned, dustPoints]) {
    points.geometry.setDrawRange(0, Math.floor(points.geometry.attributes.position.count * share));
  }
}


/* =====================================================================
   PRODUCT API — dark state, reveal timeline, orbit, projection, disposal
   ===================================================================== */
let orbitYaw = 0;
let darkTree = null;
let darkTreeMat = null;
let currentQuality = 0;

/* very dark tree silhouette for the pre-light state (the reference has no dark state) */
{
  const dip = 0.30;
  const geo = new THREE.ConeGeometry(TREE.R * 1.04, TREE.H * 0.99, 64, 6, true);
  geo.translate(0, TREE.H * 0.495, 0);
  darkTreeMat = new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: { value: 1 },
      uTime: U.time,
      uRim: { value: new THREE.Color(OPTIONS.theme.darkRim || '#7fa4cf') },
      uBody: { value: new THREE.Color(OPTIONS.theme.darkBody || '#0b1728') },
    },
    vertexShader: /* glsl */`
      varying vec3 vN;
      varying vec3 vV;
      varying float vY;
      void main(){
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = -mv.xyz;
        vY = position.y / ${(TREE.H * 0.99).toFixed(3)};
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */`
      uniform float uOpacity;
      uniform vec3 uRim;
      uniform vec3 uBody;
      varying vec3 vN;
      varying vec3 vV;
      varying float vY;
      void main(){
        vec3 n = normalize(vN);
        vec3 v = normalize(vV);
        float ndv = abs(dot(n, v));
        float rim = pow(1.0 - ndv, 2.4);
        float top = smoothstep(0.0, 0.9, vY);
        vec3 col = mix(uBody, uRim, rim * 0.55 + top * 0.06);
        float a = (0.72 + 0.28 * rim) * (0.72 + 0.28 * top) * uOpacity;
        gl_FragColor = vec4(col, a);
      }
    `,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
  });
  darkTree = new THREE.Mesh(geo, darkTreeMat);
  darkTree.frustumCulled = false;
  darkTree.renderOrder = 2;
  darkTree.visible = false;
  scene.add(darkTree);
}

function setRevealDuration(duration) {
  const D = Math.max(1.6, duration || 9);
  CONFIG.duration = D;
  TL.intro = D * 0.158;
  TL.flight = D * 0.263;
  TL.grow = D * 0.737;
  TL.burst = D * 0.821;
  TL.reveal = D;
  CONFIG.spin.rampStart = TL.grow;
  CONFIG.spin.rampEnd = TL.grow + Math.min(2.4, D * 0.26);
  CONFIG.fireworks.start = TL.burst;
  FIRE_CUTOFF = TL.reveal;
}

function setQuality(level) {
  const q = Math.max(0, Math.min(2, level | 0));
  if (q === currentQuality) return;
  currentQuality = q;
  QUALITY.level = q;
  setDrawRanges();
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  sizeBuffers(w, h, pixelRatioNow());
}

function applyTheme(theme) {
  if (!theme) return;
  const b = backdropMaterial.uniforms;
  if (b.uAuroraA) b.uAuroraA.value.set(theme.auroraA);
  if (b.uAuroraB) b.uAuroraB.value.set(theme.auroraB);
  if (b.uAuroraC) b.uAuroraC.value.set(theme.auroraC);
  if (b.uSkyTint) b.uSkyTint.value.set(theme.skyTint || '#ffffff');
  if (b.uTreeGlowCol) b.uTreeGlowCol.value.set(theme.glow);
  if (treeHaloMaterial.uniforms.uColor) treeHaloMaterial.uniforms.uColor.value.set(theme.halo);
  if (starMesh.material.uniforms.uColor) starMesh.material.uniforms.uColor.value.set(theme.star);
  if (starGlowMaterial.uniforms.uColor) starGlowMaterial.uniforms.uColor.value.set(theme.star).multiplyScalar(1.15);
  if (darkTreeMat) {
    darkTreeMat.uniforms.uRim.value.set(theme.darkRim || '#7fa4cf');
    darkTreeMat.uniforms.uBody.value.set(theme.darkBody || '#0b1728');
  }
}

/* =====================================================================
   BACKGROUNDS — galaxy / fireplace / forest / lake
   The backdrop shader is steered by a few amount uniforms; the pieces that
   cannot live in a shader (pine silhouettes, moon, fireflies, embers, the
   hearth glow) are ordinary objects that fade with those amounts.
   ===================================================================== */
const BG_PRESETS = {
  galaxy: { aurora: 1, ridge: 1, water: 1, warm: 0, moon: 0, star: 1, pines: 0, flies: 0, ember: 0, hearth: 0, dust: 1, snow: 1, flake: 1, tint: [1, 1, 1], ground: [0.010, 0.024, 0.046], moonCol: [0.86, 0.94, 1.12], newScene: [0, 0, 0] },
  fireplace: { aurora: 0, ridge: 0, water: 0, warm: 0, moon: 0, star: 0, pines: 0, flies: 0, ember: 0, hearth: 0, dust: 0.16, snow: 0, flake: 0, tint: [1, 1, 1], ground: [0.02, 0.012, 0.007], moonCol: [1.0, 0.72, 0.42], newScene: [1, 0, 0] },
  forest: { aurora: 0, ridge: 0, water: 0, warm: 0, moon: 0, star: 0, pines: 0, flies: 0, ember: 0, hearth: 0, dust: 0.42, snow: 0.55, flake: 0.35, tint: [1, 1, 1], ground: [0.02, 0.05, 0.06], moonCol: [0.7, 0.9, 1.0], newScene: [0, 1, 0] },
  lake: { aurora: 0, ridge: 0, water: 0, warm: 0, moon: 0, star: 0, pines: 0, flies: 0, ember: 0, hearth: 0, dust: 0.6, snow: 0.8, flake: 0.7, tint: [1, 1, 1], ground: [0.01, 0.02, 0.04], moonCol: [0.9, 0.95, 1.1], newScene: [0, 0, 1] },
};
const BG_KEYS = ['aurora', 'ridge', 'water', 'warm', 'moon', 'star', 'pines', 'flies', 'ember', 'hearth', 'dust', 'snow', 'flake'];
const BG_COLORS = ['tint', 'ground', 'moonCol'];
const BG = {
  target: (() => {
    let id = String((OPTIONS.background || 'galaxy')).toLowerCase();
    if (id === 'lakeside' || id === 'lake' || id === 'moon') return 'lake';
    return BG_PRESETS[id] ? id : 'galaxy';
  })(),
  cur: null,
  newW: [0, 0, 0],
  lastT: 0,
};
BG.cur = JSON.parse(JSON.stringify(BG_PRESETS.galaxy));
const bgRnd = mulberry32((CONFIG.seed ^ 0x5bd1e995) >>> 0);
let bgSnowNow = 1;
let bgDustNow = 1;
let bgFlakeNow = 1;
let bgWaterNow = 1;
const bgMoonVec = new THREE.Vector3();

function bgRadialTexture(inner, mid, outer) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const c = cv.getContext('2d');
  const g = c.createRadialGradient(64, 64, 1, 64, 64, 64);
  g.addColorStop(0, inner);
  g.addColorStop(0.22, mid);
  g.addColorStop(0.55, outer);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function bgPineTexture() {
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 256;
  const c = cv.getContext('2d');
  c.clearRect(0, 0, 128, 256);
  c.fillStyle = 'rgba(3,9,7,1)';
  c.fillRect(58, 206, 12, 50);
  const layers = 6;
  for (let i = 0; i < layers; i++) {
    const t = i / (layers - 1);
    const y = 22 + t * 182;
    const half = 16 + t * 42;
    const droop = 14 + t * 10;
    c.beginPath();
    c.moveTo(64, y - 30);
    c.quadraticCurveTo(64 + half * 1.18, y + droop * 0.45, 64 + half, y + droop);
    c.quadraticCurveTo(64 + half * 0.45, y + droop * 0.62, 64, y + droop * 0.80);
    c.quadraticCurveTo(64 - half * 0.45, y + droop * 0.62, 64 - half, y + droop);
    c.quadraticCurveTo(64 - half * 1.18, y + droop * 0.45, 64, y - 30);
    c.closePath();
    c.fill();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const bgPineTex = bgPineTexture();
const bgPineMat = new THREE.MeshBasicMaterial({ map: bgPineTex, transparent: true, opacity: 0, depthWrite: false });
const bgPineMat2 = bgPineMat.clone();
const bgPineGroup = new THREE.Group();
bgPineGroup.visible = false;
scene.add(bgPineGroup);
for (let i = 0; i < 9; i++) {
  const h = 1.9 + bgRnd() * 2.1;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(h * 0.5, h), bgPineMat);
  m.position.set((i - 4) * 0.74 + (bgRnd() - 0.5) * 0.5, h / 2 - 0.05, -3.4 - bgRnd() * 3.2);
  m.renderOrder = -70;
  bgPineGroup.add(m);
}
for (let i = 0; i < 6; i++) {
  const h = 2.5 + bgRnd() * 2.3;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(h * 0.52, h), bgPineMat2);
  m.position.set((i - 2.5) * 1.02 + (bgRnd() - 0.5) * 0.6, h / 2 - 0.06, -2.1 - bgRnd() * 1.6);
  m.renderOrder = -68;
  bgPineGroup.add(m);
}

const bgMoonMat = new THREE.MeshBasicMaterial({
  map: bgRadialTexture('rgba(244,248,255,0.92)', 'rgba(214,232,255,0.72)', 'rgba(170,200,240,0.22)'),
  transparent: true,
  opacity: 0,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  color: new THREE.Color(0.86, 0.94, 1.12),
});
const bgMoon = new THREE.Mesh(new THREE.PlaneGeometry(0.74, 0.74), bgMoonMat);
bgMoon.position.set(-2.2, 3.0, -7.6);
bgMoon.renderOrder = -80;
scene.add(bgMoon);

const bgHearthMat = new THREE.MeshBasicMaterial({
  map: bgRadialTexture('rgba(255,200,140,0.85)', 'rgba(255,140,60,0.42)', 'rgba(180,70,26,0.12)'),
  transparent: true,
  opacity: 0,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
});
const bgHearth = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 1.7), bgHearthMat);
bgHearth.position.set(0, 0.38, -1.5);
bgHearth.renderOrder = -60;
scene.add(bgHearth);

/* fireflies */
const BG_FLIES = 70;
const bgFlies = makeSoftPoints(BG_FLIES, 0);
const bgFlyBase = new Float32Array(BG_FLIES * 5);
{
  const pos = bgFlies.geometry.attributes.position.array;
  const sz = bgFlies.geometry.attributes.aSize.array;
  const al = bgFlies.geometry.attributes.aAlpha.array;
  const col = bgFlies.geometry.attributes.aColor.array;
  const tints = [[0.62, 1.0, 0.55], [1.0, 0.98, 0.55], [0.55, 1.0, 0.78], [0.95, 1.0, 0.62]];
  for (let i = 0; i < BG_FLIES; i++) {
    const bx = (bgRnd() - 0.5) * 5.0;
    const by = 0.06 + bgRnd() * 2.5;
    const bz = -2.2 + bgRnd() * 3.6;
    bgFlyBase[i * 5] = bx;
    bgFlyBase[i * 5 + 1] = by;
    bgFlyBase[i * 5 + 2] = bz;
    bgFlyBase[i * 5 + 3] = bgRnd() * TAU;
    bgFlyBase[i * 5 + 4] = 0.25 + bgRnd() * 0.75;
    pos[i * 3] = bx;
    pos[i * 3 + 1] = by;
    pos[i * 3 + 2] = bz;
    sz[i] = 5.5 + bgRnd() * 6.0;
    al[i] = 0;
    const t = tints[i % tints.length];
    col[i * 3] = t[0];
    col[i * 3 + 1] = t[1];
    col[i * 3 + 2] = t[2];
  }
  bgFlies.geometry.attributes.position.needsUpdate = true;
  bgFlies.geometry.attributes.aSize.needsUpdate = true;
  bgFlies.geometry.attributes.aAlpha.needsUpdate = true;
}
scene.add(bgFlies);

/* fireplace embers */
const BG_EMBERS = 64;
const bgEmberP = makeSoftPoints(BG_EMBERS, 0);
const bgEmberBase = new Float32Array(BG_EMBERS * 6);
{
  const pos = bgEmberP.geometry.attributes.position.array;
  const sz = bgEmberP.geometry.attributes.aSize.array;
  const al = bgEmberP.geometry.attributes.aAlpha.array;
  const col = bgEmberP.geometry.attributes.aColor.array;
  const tints = [[1.0, 0.55, 0.18], [1.0, 0.72, 0.32], [1.0, 0.38, 0.10], [1.0, 0.85, 0.55]];
  for (let i = 0; i < BG_EMBERS; i++) {
    const a = bgRnd() * TAU;
    const r = 0.15 + bgRnd() * 0.85;
    bgEmberBase[i * 6] = Math.cos(a) * r;
    bgEmberBase[i * 6 + 1] = 0.02 + bgRnd() * 0.9;
    bgEmberBase[i * 6 + 2] = Math.sin(a) * r * 0.6 - 0.2;
    bgEmberBase[i * 6 + 3] = bgRnd() * TAU;
    bgEmberBase[i * 6 + 4] = 0.18 + bgRnd() * 0.55;
    bgEmberBase[i * 6 + 5] = 0.55 + bgRnd() * 0.75;
    pos[i * 3] = bgEmberBase[i * 6];
    pos[i * 3 + 1] = 0;
    pos[i * 3 + 2] = bgEmberBase[i * 6 + 2];
    sz[i] = 4.2 + bgRnd() * 4.6;
    al[i] = 0;
    const t = tints[i % tints.length];
    col[i * 3] = t[0];
    col[i * 3 + 1] = t[1];
    col[i * 3 + 2] = t[2];
  }
  bgEmberP.geometry.attributes.position.needsUpdate = true;
  bgEmberP.geometry.attributes.aSize.needsUpdate = true;
}
scene.add(bgEmberP);

function updateBgFireflies(t, k) {
  bgFlies.visible = k > 0.012;
  if (!bgFlies.visible) return;
  const pos = bgFlies.geometry.attributes.position.array;
  const al = bgFlies.geometry.attributes.aAlpha.array;
  for (let i = 0; i < BG_FLIES; i++) {
    const bx = bgFlyBase[i * 5];
    const by = bgFlyBase[i * 5 + 1];
    const bz = bgFlyBase[i * 5 + 2];
    const ph = bgFlyBase[i * 5 + 3];
    const sp = bgFlyBase[i * 5 + 4];
    const a = t * sp + ph;
    pos[i * 3] = bx + Math.sin(a * 1.15) * 0.26;
    pos[i * 3 + 1] = by + Math.sin(a * 0.72 + 1.3) * 0.18;
    pos[i * 3 + 2] = bz + Math.cos(a * 0.93) * 0.20;
    const tw = 0.50 + 0.50 * Math.pow(Math.max(0, Math.sin(a * 1.9 + 0.6)), 2.0);
    al[i] = tw * k;
  }
  bgFlies.geometry.attributes.position.needsUpdate = true;
  bgFlies.geometry.attributes.aAlpha.needsUpdate = true;
  bgFlies.material.uniforms.uOpacity.value = 1;
}

function updateBgEmbers(t, k) {
  bgEmberP.visible = k > 0.012;
  if (!bgEmberP.visible) return;
  const pos = bgEmberP.geometry.attributes.position.array;
  const al = bgEmberP.geometry.attributes.aAlpha.array;
  for (let i = 0; i < BG_EMBERS; i++) {
    const bx = bgEmberBase[i * 6];
    const by = bgEmberBase[i * 6 + 1];
    const bz = bgEmberBase[i * 6 + 2];
    const ph = bgEmberBase[i * 6 + 3];
    const sp = bgEmberBase[i * 6 + 4];
    const life = bgEmberBase[i * 6 + 5];
    const yy = (by + t * sp) % life;
    const fade = smoothstep(0.0, 0.12, yy) * (1.0 - smoothstep(life * 0.65, life, yy));
    pos[i * 3] = bx + Math.sin(t * 0.55 + ph) * 0.055;
    pos[i * 3 + 1] = yy;
    pos[i * 3 + 2] = bz + Math.cos(t * 0.47 + ph) * 0.045;
    al[i] = fade * k * (0.55 + 0.45 * Math.sin(t * 6.0 + ph));
  }
  bgEmberP.geometry.attributes.position.needsUpdate = true;
  bgEmberP.geometry.attributes.aAlpha.needsUpdate = true;
  bgEmberP.material.uniforms.uOpacity.value = 1;
}

function updateBackground(ambT) {
  const cur = BG.cur;
  const target = BG_PRESETS[BG.target] || BG_PRESETS.galaxy;
  const nowMs = performance.now();
  let dt = (nowMs - (BG.lastMs || nowMs - 16)) / 1000;
  if (!(dt > 0) || dt > 0.25) dt = 0.016;
  BG.lastMs = nowMs;
  BG.lastT = ambT;
  const k = 1 - Math.exp(-dt * 3.2);
  let settled = true;
  const tw = target.newScene || BG_PRESETS.galaxy.newScene;
  for (let i = 0; i < 3; i++) {
    BG.newW[i] += (tw[i] - BG.newW[i]) * k;
    if (Math.abs(tw[i] - BG.newW[i]) > 0.0025) settled = false;
    else BG.newW[i] = tw[i];
  }
  for (const key of BG_KEYS) {
    cur[key] += (target[key] - cur[key]) * k;
    if (Math.abs(target[key] - cur[key]) > 0.0025) settled = false;
    else cur[key] = target[key];
  }
  for (const key of BG_COLORS) {
    for (let i = 0; i < 3; i++) {
      cur[key][i] += (target[key][i] - cur[key][i]) * k;
      if (Math.abs(target[key][i] - cur[key][i]) > 0.0025) settled = false;
      else cur[key][i] = target[key][i];
    }
  }

  const u = backdropMaterial.uniforms;
  u.uAuroraAmt.value = cur.aurora;
  u.uRidgeAmt.value = cur.ridge;
  u.uWaterAmt.value = cur.water;
  u.uWarmAmt.value = cur.warm;
  u.uMoonAmt.value = cur.moon;
  u.uStarAmt.value = cur.star;
  u.uFireAmt.value = cur.hearth;
  u.uTint.value.setRGB(cur.tint[0], cur.tint[1], cur.tint[2]);
  u.uGroundCol.value.setRGB(cur.ground[0], cur.ground[1], cur.ground[2]);
  u.uMoonCol.value.setRGB(cur.moonCol[0], cur.moonCol[1], cur.moonCol[2]);
  u.uNewSceneWeights.value.set(BG.newW[0], BG.newW[1], BG.newW[2]);

  bgSnowNow = cur.snow;
  bgDustNow = cur.dust;
  bgFlakeNow = cur.flake;
  bgWaterNow = cur.water;

  bgPineMat.opacity = cur.pines;
  bgPineMat2.opacity = cur.pines;
  bgPineGroup.visible = cur.pines > 0.012;
  bgMoon.visible = cur.moon > 0.012;
  bgHearth.visible = cur.hearth > 0.012;
  bgMoonMat.opacity = cur.moon * 0.66;
  bgMoonMat.color.setRGB(cur.moonCol[0] * 0.82, cur.moonCol[1] * 0.82, cur.moonCol[2] * 0.82);
  bgHearthMat.opacity = cur.hearth * 0.30;

  camera.updateMatrixWorld();
  bgMoonVec.copy(bgMoon.position).project(camera);
  u.uMoonPos.value.set(bgMoonVec.x * 0.5 + 0.5, bgMoonVec.y * 0.5 + 0.5);

  updateBgFireflies(ambT, cur.flies);
  updateBgEmbers(ambT, cur.ember);
}

function setBackground(id) {
  let key = String(id == null ? '' : id).toLowerCase();
  if (key === 'lakeside' || key === 'lake' || key === 'moon') key = 'lake';
  if (!BG_PRESETS[key]) return false;
  BG.target = key;
  bgBakeScale = key === 'galaxy' ? 1 : 0.62;
  return true;
}
function getBackground() { return BG.target; }

function renderScene(showT, ambT, flags = {}) {
  const dark = !!flags.dark;
  applyCamera(dark ? TL.reveal : showT);
  U.time.value = ambT;
  updateBackground(ambT);
  dustPoints.rotation.y = (ambT * TAU) / DUST.period;
  dustPoints.material.uniforms.uOpacity.value = (dark ? 0.05 : 0.5 + 0.18 * cameraMove(showT).high) * bgDustNow;
  PROGRESS.value = dark ? 1 : growthProgress(showT);
  backdropMaterial.uniforms.uTreeGlow.value = dark ? 0.04 : smoothstep(TL.flight - 0.3, TL.grow, showT);
  treeGroup.rotation.y = spinAngle(showT) + orbitYaw;
  mirrorGroup.rotation.y = treeGroup.rotation.y;
  starGroup.visible = !dark;
  if (!dark) updateStar(showT);
  /* 暗态：沿用同一棵粒子树，只把亮度压到极低（蓝灰剪影），再让挂饰保持最亮 */
  treeMaterial.uniforms.uAlpha.value = dark ? 0.06 : 0.4;
  treeHalo.visible = !dark;
  spiralMaterial.uniforms.uOpacity.value = dark ? 0.12 : 1.0;
  beadPoints.visible = !dark;
  ripple.visible = !dark && bgWaterNow > 0.3;
  if (darkTree) darkTree.visible = false;
  updateSparks(showT);
  updateSnow(ambT);
  updateRipples(showT);
  updateTrail(showT);
  updateBeads(showT);
  updateFlakes(ambT);
  bigFlakes.material.uniforms.uDim.value = bgFlakeNow * (dark ? 0.42 : 1.0);
  updateFireworks(dark ? 0 : showT);
  if (typeof flags.onFrame === 'function') flags.onFrame(showT, ambT, dark);
  bakeBackdrop();
  composer.render();
}

function setFraming(opts = {}) {
  if (opts.portraitHorizon != null) OPTIONS.portraitHorizon = opts.portraitHorizon;
  if (opts.desktopHorizon != null) OPTIONS.desktopHorizon = opts.desktopHorizon;
  if (opts.desktopAimX != null) { OPTIONS.desktopAimX = opts.desktopAimX; CAM.aimX = opts.desktopAimX; }
  if (opts.distance != null) { CAM.distance = opts.distance; camera.position.z = opts.distance; }
  if (opts.height != null) { CAM.height = opts.height; camera.position.y = opts.height; }
  if (opts.fov != null) { CAM.fov = opts.fov; }
  if (opts.flakeDim != null) bigFlakes.material.uniforms.uDim.value = opts.flakeDim;
  resize();
}

function resize() {
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  VIEW.compact = w / h < 0.9;
  applyView(w / h);
  sizeBuffers(w, h, pixelRatioNow());
}

function project(x, y, z, out = {}) {
  treeGroup.updateMatrixWorld();
  camera.updateMatrixWorld();
  const rect = canvas.getBoundingClientRect();
  const v = new THREE.Vector3(x, y, z).applyMatrix4(treeGroup.matrixWorld).project(camera);
  out.x = rect.left + (v.x * 0.5 + 0.5) * rect.width;
  out.y = rect.top + (-v.y * 0.5 + 0.5) * rect.height;
  out.z = v.z;
  out.visible = v.z > -1 && v.z < 1;
  return out;
}

function advancePointer(dt) {
  pointerDt = dt > 0 ? dt : 0;
  if (dt > 0) stepPointer(dt);
}

function dispose() {
  window.removeEventListener('pointermove', trackPointer);
  window.removeEventListener('pointerdown', trackPointer);
  window.removeEventListener('pointerup', onPointerUp);
  window.removeEventListener('pointercancel', releasePointer);
  window.removeEventListener('blur', releasePointer);
  scene.traverse((obj) => {
    if (obj.geometry && obj.geometry.dispose) obj.geometry.dispose();
    const m = obj.material;
    if (m) {
      if (Array.isArray(m)) m.forEach((mm) => mm.dispose && mm.dispose());
      else if (m.dispose) m.dispose();
    }
  });
  if (bake.target) bake.target.dispose();
  try { if (composer.dispose) composer.dispose(); } catch (err) { /* ignore */ }
  try { if (renderer.renderLists && renderer.renderLists.dispose) renderer.renderLists.dispose(); } catch (err) { /* ignore */ }
}

setRevealDuration(CONFIG.duration);
applyTheme(OPTIONS.theme);
resize();

return {
  THREE,
  scene,
  camera,
  canvas,
  renderer,
  U,
  treeGroup,
  ornamentGroup,
  TREE,
  CONFIG,
  TL: () => TL,
  resize,
  setFraming,
  setBackground,
  getBackground,
  render: renderScene,
  setRevealDuration,
  setQuality,
  applyTheme,
  project,
  stepPointer: advancePointer,
  setOrbitYaw(v) { orbitYaw = v; },
  getOrbitYaw() { return orbitYaw; },
  setDarkTree(on) {
    if (darkTree) { darkTree.visible = !!on; darkTreeMat.uniforms.uOpacity.value = on ? 1 : 0; }
  },
  dispose,
  world: null,
};
}
