/* =====================================================================
   三套 Codex 设计背景（壁炉 / 雪林 / 湖畔）的 GLSL 源码
   由 .qa/codex-bg/shaders 整合而来；共享 helper 全部加 cx 前缀，
   避免和 tree-scene.js 里已有的 hash21 / fbm3 / starField 重名。
   坐标约定：p = (uv - 0.5) * vec2(uAspect, 1.0)，y 向上，屏幕高度为 1。
   ===================================================================== */

export const CODEX_BACKGROUND_GLSL = /* glsl */`
    #define CX_GAIN_FIRE 0.42
    #define CX_GAIN_FOREST 0.42
    #define CX_GAIN_LAKE 0.31
    #define CX_GAMMA 0.95

    float cxHash21(vec2 p){
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float cxNoise2(vec2 p){
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(cxHash21(i), cxHash21(i + vec2(1.0, 0.0)), f.x),
                 mix(cxHash21(i + vec2(0.0, 1.0)), cxHash21(i + vec2(1.0, 1.0)), f.x), f.y);
    }
    float cxFbm(vec2 p){
      float a = 0.5;
      float v = 0.0;
      for (int i = 0; i < 4; i++) {
        v += a * cxNoise2(p);
        p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.03 + 3.7;
        a *= 0.5;
      }
      return v;
    }
    float cxSdBox(vec2 p, vec2 b){
      vec2 q = abs(p) - b;
      return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    }
    float cxSdSegment(vec2 p, vec2 a, vec2 b){
      vec2 pa = p - a;
      vec2 ba = b - a;
      return length(pa - ba * clamp(dot(pa, ba) / max(dot(ba, ba), 0.0001), 0.0, 1.0));
    }
    float cxStarField(vec2 p, float t){
      vec2 grid = p * 145.0;
      vec2 id = floor(grid);
      vec2 f = fract(grid) - 0.5;
      float h = cxHash21(id);
      vec2 offset = (vec2(cxHash21(id + 9.3), cxHash21(id + 2.7)) - 0.5) * 0.64;
      float star = exp(-length(f - offset) * 30.0) * step(0.987, h);
      return star * (0.65 + 0.35 * sin(t * 0.6 + h * 91.0));
    }


float cxFireMask(float d) {
  return 1.0 - smoothstep(-0.0012, 0.0012, d);
}

float cxFireArch(vec2 q, float radius, float floorY, float springY) {
  float stem = cxSdBox(q - vec2(0.0, (floorY + springY) * 0.5),
                    vec2(radius, (springY - floorY) * 0.5));
  float crown = length(q - vec2(0.0, springY)) - radius;
  return min(stem, crown);
}

// Two slowly moving, tapered volumes make each flame irregular, never a triangle.
vec3 cxFireTongue(vec2 q, float x, float h, float seed, float t) {
  float yy = (q.y + 0.108) / h;
  float vy = clamp(yy, 0.0, 1.0);
  float lean = sin(t * 1.45 + seed + vy * 3.5) * (0.002 + 0.010 * vy);
  lean += sin(t * 2.65 - vy * 8.0 + seed * 2.7) * 0.003 * vy;
  float width = (0.011 + 0.007 * sin(seed)) * pow(1.0 - vy, 0.65);
  width *= 0.88 + 0.16 * sin(t * 1.8 + seed - vy * 9.0);
  float dx = abs(q.x - x - lean);
  float body = 1.0 - smoothstep(width * 0.45, width + 0.004, dx);
  body *= smoothstep(-0.03, 0.05, yy) * (1.0 - smoothstep(0.82, 1.0, yy));
  float hot = (1.0 - smoothstep(width * 0.10, width * 0.70 + 0.0005, dx));
  hot *= 1.0 - smoothstep(0.20, 0.90, yy);
  vec3 flame = mix(vec3(0.88, 0.105, 0.009), vec3(1.38, 0.72, 0.17), hot);
  flame = mix(flame, vec3(1.45, 1.05, 0.53), hot * (1.0 - vy) * 0.48);
  return flame * body;
}

vec3 cxSceneFireplace(vec2 p, float t) {
  float cx = min(0.40, uAspect * 0.26);
  vec2 q = p - vec2(cx, -0.155);
  float flicker = 0.91 + 0.045 * sin(t * 2.1) + 0.025 * sin(t * 4.7 + 1.4);
  vec2 lamp = vec2(cx, -0.225);
  float warmth = exp(-length((p - lamp) * vec2(1.15, 0.95)) * 5.3) * flicker;
  float grain = cxNoise2(p * vec2(95.0, 12.0));
  float grainFine = cxNoise2(p * vec2(210.0, 22.0));

  // Walnut planks recede into a low-light room; thin seams are not an outline grid.
  vec3 col = mix(vec3(0.012, 0.017, 0.023), vec3(0.036, 0.025, 0.021), 0.65);
  col += vec3(0.018, 0.009, 0.004) * (grain * 0.65 + grainFine * 0.35);
  col += vec3(0.16, 0.073, 0.022) * warmth;
  float board = fract((p.y + 0.32) * 10.3);
  float seam = 1.0 - smoothstep(0.008, 0.027, min(board, 1.0 - board));
  col *= 1.0 - seam * 0.21;
  col += vec3(0.015, 0.007, 0.003) * exp(-abs(board - 0.045) * 130.0) * warmth;

  // An old window to the right carries just a breath of cold blue night light.
  float wx = min(uAspect * 0.43, 0.76);
  vec2 w = p - vec2(wx, 0.205);
  float winD = cxSdBox(w, vec2(0.092, 0.172));
  float winFrame = cxFireMask(cxSdBox(w, vec2(0.107, 0.187)));
  vec3 frame = vec3(0.031, 0.025, 0.023) + warmth * vec3(0.060, 0.025, 0.008);
  col = mix(col, frame, winFrame);
  vec3 night = mix(vec3(0.014, 0.028, 0.047), vec3(0.037, 0.067, 0.090),
                   1.0 - smoothstep(-0.172, 0.172, w.y));
  night += vec3(0.025, 0.037, 0.048) * exp(-length(w - vec2(0.07, 0.10)) * 8.0);
  // Frost only at the rim keeps the night window quiet.
  float frost = smoothstep(-0.020, -0.001, winD) * (0.4 + 0.6 * cxNoise2(w * 170.0));
  night += vec3(0.028, 0.043, 0.055) * frost;
  col = mix(col, night, cxFireMask(winD));
  float muntin = max(cxFireMask(cxSdBox(w, vec2(0.0035, 0.173))),
                     cxFireMask(cxSdBox(w - vec2(0.0, 0.018), vec2(0.092, 0.0035))));
  col = mix(col, frame * 0.72, muntin);
  col += vec3(0.012, 0.019, 0.026) * exp(-max(winD, 0.0) * 20.0) * (1.0 - winFrame);

  // Chimney breast: shadow behind, limestone face and a softly worn edge.
  float chimneyD = cxSdBox(p - vec2(cx, 0.270), vec2(0.190, 0.255));
  float chimneyShadow = exp(-max(chimneyD, 0.0) * 58.0) * (1.0 - cxFireMask(chimneyD));
  col *= 1.0 - chimneyShadow * 0.24;
  float stoneNoise = cxNoise2(p * 78.0) * 0.5 + cxNoise2(p * 205.0) * 0.5;
  float chimneyLight = exp(-length(p - lamp) * 3.3) * flicker;
  vec3 stone = vec3(0.041, 0.039, 0.035) + vec3(0.14, 0.081, 0.036) * chimneyLight;
  stone *= 0.90 + stoneNoise * 0.18;
  float courses = fract((p.y + 0.04) * 11.5);
  float courseLine = 1.0 - smoothstep(0.008, 0.027, min(courses, 1.0 - courses));
  float courseIndex = floor((p.y + 0.04) * 11.5);
  float brickX = fract((p.x - cx) * 7.2 + mod(courseIndex, 2.0) * 0.5);
  float joint = 1.0 - smoothstep(0.003, 0.014, min(brickX, 1.0 - brickX));
  stone *= 1.0 - max(courseLine, joint) * 0.20;
  stone += vec3(0.011, 0.009, 0.006) * (1.0 - smoothstep(0.0, 0.004, abs(p.x - cx + 0.188)));
  col = mix(col, stone, cxFireMask(chimneyD));

  // Lower surround is one solid arch, with a gently illuminated bevel at its edge.
  float outerD = cxFireArch(q, 0.164, -0.147, 0.037);
  float openingD = cxFireArch(q, 0.118, -0.128, 0.037);
  float outer = cxFireMask(outerD);
  float opening = cxFireMask(openingD);
  float archBevel = exp(-abs(openingD - 0.010) * 135.0);
  float stoneWarmth = exp(-length((q - vec2(0.0, -0.08)) * vec2(1.0, 0.8)) * 8.0);
  vec3 surround = vec3(0.073, 0.062, 0.048) + vec3(0.25, 0.124, 0.043) * stoneWarmth * flicker;
  surround *= 0.86 + 0.24 * stoneNoise;
  surround += vec3(0.075, 0.047, 0.022) * archBevel;
  // Individual voussoirs are restrained radial joints only around the curved crown.
  float theta = atan(q.y - 0.037, q.x);
  float arcJoint = abs(sin(theta * 9.0));
  float archJoint = (1.0 - smoothstep(0.025, 0.065, arcJoint)) * smoothstep(0.020, 0.048, q.y);
  float legJoints = (1.0 - smoothstep(0.010, 0.045, abs(sin((q.y + 0.147) * 61.0))))
                   * (1.0 - smoothstep(0.018, 0.037, q.y));
  surround *= 1.0 - max(archJoint, legJoints) * 0.32;
  col = mix(col, surround, outer);

  // Recess: dark soot at the roof, warm brick close to the embers.
  vec3 recess = vec3(0.007, 0.005, 0.004);
  float recessGlow = exp(-length((q - vec2(0.0, -0.09)) * vec2(1.0, 1.35)) * 18.0);
  recess += vec3(0.15, 0.031, 0.005) * recessGlow * flicker;
  float backLine = 1.0 - smoothstep(0.010, 0.035, abs(sin((q.y + 0.15) * 90.0)));
  recess *= 1.0 - backLine * 0.26;
  recess += vec3(0.11, 0.030, 0.004) * exp(-abs(openingD + 0.007) * 150.0)
            * (1.0 - smoothstep(-0.02, 0.15, q.y));

  // Fire is confined to the hearth. Broad warm emission never fills the whole screen.
  vec3 flame = vec3(0.0);
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    float seed = fi * 2.37 + 0.8;
    float x = (fi - 3.0) * 0.022;
    float h = 0.092 + 0.067 * (0.5 + 0.5 * sin(seed + t * 1.05));
    h *= 1.0 - abs(fi - 3.0) * 0.07;
    flame = max(flame, cxFireTongue(q, x, h, seed, t));
  }
  recess += flame;
  float emberBed = exp(-pow(q.x / 0.079, 4.0) - pow((q.y + 0.112) / 0.014, 2.0));
  recess += vec3(0.85, 0.16, 0.012) * emberBed * flicker;

  // Charred logs silhouette the flame. A narrow glowing underside gives them volume.
  float logA = cxSdSegment(q, vec2(-0.080, -0.114), vec2(0.065, -0.091)) - 0.010;
  float logB = cxSdSegment(q, vec2(-0.055, -0.088), vec2(0.080, -0.118)) - 0.009;
  float logsD = min(logA, logB);
  float charTexture = cxNoise2(q * vec2(180.0, 400.0));
  vec3 logColor = vec3(0.025, 0.011, 0.005) * (0.7 + 0.7 * charTexture);
  logColor += vec3(0.22, 0.047, 0.006) * exp(-abs(logsD + 0.001) * 360.0) * flicker;
  logColor += vec3(0.13, 0.022, 0.002) * pow(charTexture, 9.0);
  recess = mix(recess, logColor, cxFireMask(logsD));

  // A few dim rising embers, rather than a second snowfall system.
  for (int i = 0; i < 5; i++) {
    float seed = float(i) * 1.773;
    float age = fract(t * (0.075 + float(i) * 0.008) + seed);
    vec2 sparkPos = vec2(sin(seed * 7.0) * 0.062 + sin(age * 9.0 + seed) * 0.012,
                        -0.085 + age * 0.205);
    float spark = exp(-length((q - sparkPos) * vec2(1.0, 0.6)) * 1400.0);
    recess += vec3(1.0, 0.31, 0.045) * spark * sin(age * 3.141593);
  }
  col = mix(col, recess, opening);

  // Thick walnut mantel and a narrow, lit edge below it anchor the architecture.
  vec2 mant = p - vec2(cx, 0.059);
  float mantD = cxSdBox(mant, vec2(0.220, 0.017));
  float mantShadow = exp(-max(cxSdBox(p - vec2(cx, 0.035), vec2(0.214, 0.013)), 0.0) * 120.0);
  col *= 1.0 - mantShadow * 0.24;
  vec3 mantleCol = vec3(0.059, 0.035, 0.018) + vec3(0.075, 0.035, 0.009) * warmth;
  mantleCol *= 0.86 + 0.20 * cxNoise2(p * vec2(20.0, 390.0));
  mantleCol += vec3(0.042, 0.023, 0.008) * exp(-abs(mant.y - 0.014) * 550.0);
  col = mix(col, mantleCol, cxFireMask(mantD));

  // Modest evergreen garland, with warm candle-sized bulbs along its drooping arc.
  float gx = (p.x - cx) / 0.21;
  float gy = 0.088 - 0.017 * (1.0 - gx * gx);
  float greenery = (1.0 - smoothstep(0.004, 0.012, abs(p.y - gy)))
                   * (1.0 - smoothstep(0.96, 1.05, abs(gx)));
  float leaf = 0.6 + 0.4 * cxNoise2(p * 210.0);
  col = mix(col, vec3(0.027, 0.043, 0.029) * leaf + warmth * vec3(0.020, 0.014, 0.003), greenery);
  for (int i = 0; i < 7; i++) {
    float bx = (float(i) - 3.0) / 3.0;
    vec2 bulbPos = vec2(cx + bx * 0.19, 0.088 - 0.017 * (1.0 - bx * bx));
    float d = length(p - bulbPos);
    col += vec3(0.14, 0.070, 0.025) * exp(-d * 140.0);
    col += vec3(0.63, 0.39, 0.15) * (1.0 - smoothstep(0.0006, 0.0018, d));
  }

  // Floor: longboards and a soft reflection with a visible, low stone hearth.
  float floorMask = 1.0 - smoothstep(-0.324, -0.320, p.y);
  float depth = max(0.018, -p.y - 0.29);
  float floorGrain = cxNoise2(vec2(p.x * 55.0 / (depth + 0.20), p.y * 45.0));
  vec3 floorCol = vec3(0.019, 0.016, 0.015) * (0.85 + floorGrain * 0.28);
  float reflectedWarm = exp(-pow((p.x - cx) / (0.13 + depth * 0.38), 2.0))
                        * exp(-depth * 5.0) * flicker;
  floorCol += vec3(0.13, 0.055, 0.013) * reflectedWarm * (0.8 + 0.2 * floorGrain);
  float floorPlank = fract((p.x - cx) / (depth + 0.38) * 5.0);
  float floorJoint = 1.0 - smoothstep(0.004, 0.016, min(floorPlank, 1.0 - floorPlank));
  floorCol *= 1.0 - floorJoint * 0.35;
  col = mix(col, floorCol, floorMask);
  vec2 hearth = p - vec2(cx, -0.306);
  float hearthD = cxSdBox(hearth, vec2(0.196 + clamp(-hearth.y * 0.35, 0.0, 0.009), 0.023));
  vec3 hearthCol = vec3(0.056, 0.045, 0.032) + vec3(0.18, 0.081, 0.022) * exp(-abs(hearth.x) * 10.0) * flicker;
  hearthCol *= 0.9 + 0.16 * stoneNoise;
  hearthCol *= 0.65 + 0.35 * smoothstep(-0.004, 0.003, hearth.y);
  col = mix(col, hearthCol, cxFireMask(hearthD));

  // Falloff protects both the tree silhouette and the text at the left edge.
  float leftShade = 0.74 + 0.26 * smoothstep(-uAspect * 0.48, uAspect * 0.15, p.x);
  col *= leftShade;
  col *= 1.0 - 0.30 * smoothstep(0.28, 0.70, length(p * vec2(0.5, 1.0)));
  return max(col, vec3(0.0));
}


float cxForestCoverage(float d, float aa) {
  return 1.0 - smoothstep(-aa, aa, d);
}

float cxForestSquare(float x) {
  return x * x;
}

// A pine is built from overlapping, slightly drooping boughs, rather than
// stacked triangles. The thin upper surfaces carry the snow independently.
vec4 cxForestPine(vec2 p, vec2 root, float height, float breadth,
                float seed, vec3 foliage, vec3 snow) {
  vec2 q = (p - root) / height;
  q.x /= breadth;
  if (abs(q.x) > 0.31 || q.y < -0.025 || q.y > 1.025) {
    return vec4(0.0);
  }
  float distanceSoftness = 1.0 - smoothstep(0.42, 0.86, height);
  float aa = 0.00125 / height + distanceSoftness * 0.0022;
  q.x -= 0.007 * sin(q.y * 3.7 + seed) * q.y
       + 0.009 * sin(seed * 1.8) * q.y * q.y;
  float trunk = cxForestCoverage(cxSdBox(q - vec2(0.0, 0.25), vec2(0.007, 0.25)), aa);
  vec3 col = vec3(0.035, 0.045, 0.044);
  float alpha = trunk;

  float spineWidth = mix(0.029, 0.0007, clamp((q.y - 0.09) / 0.91, 0.0, 1.0));
  float spineD = max(abs(q.x) - spineWidth, max(0.09 - q.y, q.y - 1.0));
  float spine = cxForestCoverage(spineD, aa);
  col = mix(col, foliage * 0.83, spine);
  alpha = max(alpha, spine);

  for (int j = 0; j < 11; j++) {
    float k = float(j);
    float f = k * 0.1;
    float side = sign(q.x + 0.00001);
    float y = 0.135 + 0.078 * k + 0.007 * sin(k * 2.41 + seed);
    float width = 0.244 * pow(1.0 - f * 0.94, 0.86);
    width *= 1.0 + 0.115 * sin(seed + k * 1.87 + side * 0.74);
    float x = abs(q.x);
    float r = x / width;
    float rr = min(r, 1.25);
    float crest = y + 0.039 * (1.0 - f * 0.30)
                - 0.022 * rr - 0.027 * rr * rr;
    crest += (0.0018 * sin(rr * 19.0 + seed + k * 1.7)
           + 0.0011 * sin(rr * 43.0 + seed * 2.3 + k))
           * smoothstep(0.12, 0.85, rr);
    crest += side * 0.005 * sin(seed + k * 2.7) * min(rr, 1.0);
    float thickness = (0.048 - f * 0.022)
                    + 0.021 * (1.0 - min(r, 1.0));
    thickness *= 1.0 - 0.81 * smoothstep(0.53, 1.025, r);
    float lower = crest - thickness
                + 0.0036 * sin(rr * 29.0 + seed * 2.0 + k * 2.1)
                * sin(rr * 47.0 + k * 1.3 + seed);
    float branchD = max(x - width, max(q.y - crest, lower - q.y));
    float branch = cxForestCoverage(branchD, aa);
    float upper = clamp((q.y - lower) / max(thickness, 0.001), 0.0, 1.0);
    vec3 branchColor = foliage * (0.66 + 0.34 * upper);
    branchColor += vec3(0.004, 0.009, 0.009)
                 * (0.5 + 0.5 * sin(rr * 36.0 + k + seed)) * upper;

    float snowDepth = (0.0057 - f * 0.0018)
                    * (0.86 + 0.14 * sin(rr * 16.0 + k * 2.0 + seed));
    float snowCap = 1.0 - smoothstep(snowDepth, snowDepth + aa * 1.6, crest - q.y);
    snowCap *= smoothstep(0.025, 0.19, r)
             * (1.0 - smoothstep(0.86, 1.025, r));
    float snowBreaks = 0.65 * sin(rr * 9.0 + k * 2.43 + seed)
                     + 0.35 * sin(rr * 21.0 + k + seed * 1.8);
    snowCap *= 0.18 + 0.82 * smoothstep(-0.42, 0.35, snowBreaks);
    float snowRelief = 0.70 + 0.30 * upper;
    snowRelief *= 0.87 + 0.13 * sin(rr * 9.0 + seed + k * 1.2);
    vec3 snowColor = snow * snowRelief * (0.94 + 0.06 * side);
    branchColor = mix(branchColor, snowColor, snowCap * 0.76);
    col = mix(col, branchColor, branch);
    alpha = max(alpha, branch);
  }
  return vec4(col, alpha);
}

vec3 cxForestOver(vec3 below, vec4 tree) {
  return mix(below, tree.rgb, tree.a);
}

float cxForestStars(vec2 p, float t) {
  vec2 cell = floor(p * 48.0);
  vec2 f = fract(p * 48.0);
  float h = cxHash21(cell + vec2(13.7, 21.1));
  vec2 point = vec2(cxHash21(cell + 7.6), cxHash21(cell - 16.3));
  float dotLight = 1.0 - smoothstep(0.018, 0.065, length(f - point));
  return dotLight * step(0.994, h)
       * (0.68 + 0.32 * sin(t * 0.22 + h * 87.0))
       * smoothstep(-0.04, 0.29, p.y);
}

vec3 cxSceneForest(vec2 p, float t) {
  float halfView = 0.5 * uAspect;
  float wide = smoothstep(0.65, 1.55, uAspect);
  float breadth = mix(0.79, 0.97, wide);
  float center = 0.035;
  float opening = mix(0.19, 0.325, wide);

  // An ink-blue sky and diffuse moonlight keep the particle tree in front
  // of this scene as the brightest object.
  float skyHeight = smoothstep(-0.23, 0.5, p.y);
  vec3 col = mix(vec3(0.046, 0.105, 0.135), vec3(0.008, 0.023, 0.046), skyHeight);
  vec2 moon = vec2(halfView * 0.73, 0.335);
  vec2 moonP = p - moon;
  float halo = exp(-dot(moonP, moonP) * 16.0);
  float innerHalo = exp(-dot(moonP, moonP) * 100.0);
  col += vec3(0.025, 0.047, 0.067) * halo;
  col += vec3(0.020, 0.033, 0.040) * innerHalo;
  float moonDisc = 1.0 - smoothstep(0.022, 0.027, length(moonP));
  float moonVeil = 0.66 + 0.34 * cxNoise2(p * vec2(15.0, 30.0) + vec2(t * 0.004, 3.2));
  col += vec3(0.19, 0.25, 0.27) * moonDisc * moonVeil * 0.48;
  col += vec3(0.36, 0.48, 0.56) * cxForestStars(p, t) * 0.25;

  // A broad, almost imperceptible diagonal shaft, softened by moving haze.
  float belowMoon = moon.y - p.y;
  float beamCenter = moon.x - belowMoon * 0.57;
  float beamWidth = 0.055 + max(belowMoon, 0.0) * 0.23;
  float beam = exp(-cxForestSquare((p.x - beamCenter) / beamWidth));
  beam *= smoothstep(-0.04, 0.10, belowMoon)
        * (1.0 - smoothstep(0.50, 0.94, belowMoon));
  float cloud = cxFbm(p * vec2(3.2, 7.0) + vec2(t * 0.006, 8.1));
  col += vec3(0.026, 0.041, 0.049) * beam * (0.45 + 0.55 * cloud);

  float terrainNoise = cxNoise2(vec2(p.x * 2.1, 9.3));
  float horizon = -0.165 + 0.018 * sin(p.x * 3.2 + 0.7)
                + 0.017 * (terrainNoise - 0.5);

  // First depth plane: small, hazy trees on the far bank.
  float farStep = max(0.075, (halfView + 0.17 - opening) / 5.0);
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float seed = cxHash21(vec2(fi + 0.5, 4.8));
    float leftX = center - opening + 0.048 - fi * farStep - seed * 0.035;
    float rightX = center + opening - 0.048 + fi * farStep + (1.0 - seed) * 0.025;
    float leftH = 0.205 + 0.160 * seed;
    float rightH = 0.215 + 0.170 * cxHash21(vec2(fi + 4.5, 1.1));
    vec3 distantLeaf = vec3(0.050, 0.103, 0.120);
    vec3 distantSnow = vec3(0.105, 0.163, 0.185);
    col = cxForestOver(col, cxForestPine(p, vec2(leftX, -0.158), leftH,
                     breadth * (0.77 + seed * 0.23), fi * 3.1 + 2.0, distantLeaf, distantSnow * 0.83));
    col = cxForestOver(col, cxForestPine(p, vec2(rightX, -0.153), rightH,
                     breadth * (1.0 - seed * 0.24), fi * 2.7 + 7.0, distantLeaf, distantSnow));
  }

  float farFog = exp(-cxForestSquare((p.y + 0.112) * 7.8));
  col = mix(col, vec3(0.085, 0.145, 0.172), farFog * (0.18 + cloud * 0.19));

  // Snow is layered in very broad banks with a subtle central light pool.
  float land = 1.0 - smoothstep(horizon - 0.003, horizon + 0.003, p.y);
  float depth = clamp((horizon - p.y) / 0.39, 0.0, 1.0);
  vec3 ground = mix(vec3(0.133, 0.205, 0.239), vec3(0.044, 0.097, 0.130), depth);
  float pathX = center + 0.028 * sin(depth * 4.1);
  float pathWidth = 0.046 + depth * 0.34;
  float lightPool = exp(-cxForestSquare((p.x - pathX) / pathWidth));
  ground += vec3(0.023, 0.041, 0.048) * lightPool * (0.5 + 0.5 * depth);
  float ridge1 = p.y + 0.260 + 0.030 * sin(p.x * 4.1 - 0.7);
  float ridge2 = p.y + 0.398 + 0.035 * sin(p.x * 2.9 + 1.4);
  ground += vec3(0.018, 0.027, 0.031) * exp(-ridge1 * ridge1 * 1050.0);
  ground += vec3(0.012, 0.020, 0.025) * exp(-ridge2 * ridge2 * 750.0);
  float snowBank = p.y + 0.325 + 0.018 * sin(p.x * 5.4 + 0.9)
                 + 0.012 * sin(p.x * 10.7 - 1.2);
  ground += vec3(0.009, 0.015, 0.019) * exp(-snowBank * snowBank * 510.0);
  ground += vec3(0.007, 0.011, 0.013) * (terrainNoise - 0.5) * (0.4 + depth);
  ground -= vec3(0.011, 0.017, 0.019)
          * exp(-cxForestSquare((ridge1 + 0.032) * 27.0));
  float snowTexture = cxNoise2(p * vec2(88.0, 135.0));
  ground += (snowTexture - 0.5) * vec3(0.004, 0.006, 0.007) * depth;
  col = mix(col, ground, land);

  // Second depth plane: staggered trunks flank the open central corridor.
  float midStep = max(0.115, (halfView - opening) * 0.55);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float seed = cxHash21(vec2(fi + 11.2, 3.7));
    float leftX = center - opening - 0.045 - fi * midStep;
    float rightX = center + opening + 0.045 + fi * midStep;
    float baseY = -0.305 - fi * 0.028 + 0.013 * sin(fi * 2.7);
    float leftH = 0.525 + seed * 0.20;
    float rightH = 0.545 + (1.0 - seed) * 0.17;
    float shadowL = exp(-cxForestSquare((p.x - leftX + 0.035) / (leftH * 0.22))
                       -cxForestSquare((p.y - baseY + 0.008) / 0.018));
    float shadowR = exp(-cxForestSquare((p.x - rightX + 0.055) / (rightH * 0.25))
                       -cxForestSquare((p.y - baseY + 0.008) / 0.019));
    col *= 1.0 - (shadowL + shadowR) * land * 0.13;
    col = cxForestOver(col, cxForestPine(p, vec2(leftX, baseY), leftH,
                     breadth * (0.90 + seed * 0.16), 3.0 + fi * 2.3,
                     vec3(0.031, 0.068, 0.078), vec3(0.146, 0.224, 0.250)));
    col = cxForestOver(col, cxForestPine(p, vec2(rightX, baseY), rightH,
                     breadth * (1.04 - seed * 0.18), 7.2 + fi * 3.4,
                     vec3(0.035, 0.077, 0.086), vec3(0.191, 0.281, 0.307)));
  }

  float lowMist = exp(-cxForestSquare((p.y + 0.24) * 13.0))
                * (0.4 + 0.6 * cloud);
  col = mix(col, vec3(0.105, 0.176, 0.202), lowMist * 0.075);
  float middleMist = exp(-cxForestSquare((p.y + 0.075) * 5.6))
                   * (0.45 + 0.55 * cloud);
  col = mix(col, vec3(0.076, 0.133, 0.158), middleMist * 0.23);

  // Third depth plane: two close trees extend beyond the image edges.
  // On phones their trunks move outside the viewport, preserving the tree
  // and controls in the middle instead of squeezing them between branches.
  float leftNear = -halfView + mix(-0.10, 0.018, wide);
  float rightNear = halfView + mix(0.11, -0.028, wide);
  col = cxForestOver(col, cxForestPine(p, vec2(leftNear, -0.610), 1.190,
                   breadth, 15.8,
                   vec3(0.006, 0.028, 0.032), vec3(0.174, 0.255, 0.279)));
  col = cxForestOver(col, cxForestPine(p, vec2(rightNear, -0.625), 1.145,
                   breadth, 22.3,
                   vec3(0.006, 0.034, 0.038), vec3(0.282, 0.381, 0.398)));

  float titleShade = (1.0 - smoothstep(-halfView, min(0.02, -halfView + 0.82), p.x))
                   * smoothstep(-0.09, 0.19, p.y);
  col *= 1.0 - titleShade * 0.35;
  vec2 vignetteP = p / vec2(max(halfView, 0.3), 0.62);
  col *= clamp(1.0 - 0.12 * dot(vignetteP, vignetteP), 0.70, 1.0);
  return max(col, vec3(0.0));
}


float cxLakeRidge(float x, float seed) {
  return -.145 + .048*cxNoise2(vec2(x*3.8,seed)) + .045*cxNoise2(vec2(x*7.3,seed+3.0));
}
float cxLakePine(vec2 p, float h) {
  float trunk=(1.0-smoothstep(.003,.006,abs(p.x)))*step(0.0,p.y)*step(p.y,h);
  float foliage=0.0;
  for(int j=0;j<5;j++) {
    float k=float(j);
    float by=h*(.14+k*.14);
    float tip=by+h*.34;
    float width=h*(.32-k*.04)*clamp((tip-p.y)/(tip-by),0.0,1.0);
    foliage=max(foliage,(1.0-smoothstep(width,width+.002,abs(p.x)))*step(by,p.y)*step(p.y,tip));
  }
  return max(trunk,foliage);
}
vec3 cxSceneLake(vec2 p, float t) {
  float horizon=-.15;
  vec2 moon=vec2(min(.43,uAspect*.28),.245);
  float md=length(p-moon);
  vec3 col=mix(vec3(.036,.081,.125),vec3(.004,.010,.027),smoothstep(horizon,.50,p.y));
  col+=vec3(.055,.095,.135)*exp(-md*6.0);
  col+=cxStarField(p,t)*vec3(.56,.65,.77)*smoothstep(-.02,.16,p.y)*.65;
  // Diffuse cirrus, deliberately softer than the moon or the tree.
  float cloud=cxFbm(vec2(p.x*2.7+t*.002,p.y*13.0));
  col+=vec3(.016,.027,.038)*smoothstep(.42,.76,cloud)*smoothstep(.06,.28,p.y);
  col+=vec3(.20,.26,.32)*exp(-md*35.0);
  float disc=1.0-smoothstep(.032,.0335,md);
  float lunarTexture=.90+.10*cxNoise2((p-moon)*180.0);
  col=mix(col,vec3(.77,.84,.86)*lunarTexture,disc*.92);
  float ridge=cxLakeRidge(p.x,17.0);
  float farMask=1.0-smoothstep(ridge-.001,ridge+.0015,p.y);
  vec3 mountain=vec3(.028,.053,.079);
  float snow=1.0-smoothstep(.003,.016,ridge-p.y);
  mountain+=vec3(.045,.068,.083)*snow*(.45+.55*cxNoise2(vec2(p.x*65.0,p.y*70.0)));
  col=mix(col,mountain,farMask);
  float nearRidge=cxLakeRidge(p.x+.72,83.0)-.035;
  col=mix(col,vec3(.011,.027,.040),1.0-smoothstep(nearRidge-.002,nearRidge+.002,p.y));
  // A low ribbon of mist separates the shore from its reflection.
  col+=vec3(.035,.067,.080)*exp(-abs(p.y-horizon)*90.0);
  if(p.y<horizon) {
    float depth=horizon-p.y;
    vec2 w=vec2(p.x*7.0,depth*64.0);
    float wave=cxNoise2(w+vec2(t*.075,-t*.10));
    float fine=cxNoise2(vec2(p.x*55.0,depth*320.0)+vec2(t*.10,t*.20));
    float ripple=sin(depth*465.0+wave*5.0+t*.70);
    vec3 waterCol=mix(vec3(.018,.047,.067),vec3(.005,.018,.031),smoothstep(0.0,.4,depth));
    waterCol+=vec3(.009,.022,.031)*wave;
    float width=.013+depth*.21;
    float path=exp(-pow((p.x-moon.x+.008*sin(depth*90.0+t*.4))/width,2.0));
    float streak=pow(max(0.0,ripple),20.0)*smoothstep(.28,.70,fine);
    float broken=cxNoise2(vec2(p.x*110.0,depth*530.0)+vec2(t*.13,0.0));
    waterCol+=vec3(.52,.66,.74)*path*streak*(.40+.65*exp(-depth*4.0));
    waterCol+=vec3(.034,.055,.069)*path*(.2+.8*broken)*exp(-depth*3.0);
    waterCol+=vec3(.008,.020,.029)*pow(max(0.0,ripple),5.0)*(.2+.8*wave)*exp(-depth*2.0);
    waterCol+=vec3(.008,.013,.017)*pow(max(0.0,sin(depth*870.0+broken*3.0+t*.35)),13.0)*smoothstep(.48,.75,fine);
    waterCol+=vec3(.021,.044,.052)*exp(-depth*55.0);
    col=mix(col,waterCol,smoothstep(0.0,.003,depth));
  }
  // Two quiet banks frame the water, while the centre remains open.
  float shore=-.39+.11*pow(clamp(abs(p.x)/(uAspect*.52),0.0,1.0),2.8);
  float bank=1.0-smoothstep(shore-.002,shore+.002,p.y);
  vec3 bankCol=vec3(.013,.030,.045)+vec3(.032,.051,.062)*exp(-abs(p.y-shore)*45.0);
  col=mix(col,bankCol,bank);
  for(int i=0;i<8;i++) {
    float fi=float(i);
    float side=mod(fi,2.0)*2.0-1.0;
    float tx=side*(uAspect*.43+cxHash21(vec2(fi,11.0))*.09);
    float h=.10+cxHash21(vec2(fi,37.0))*.12;
    float pine=cxLakePine(p-vec2(tx,-.32),h);
    col=mix(col,vec3(.006,.017,.026),pine*.86);
  }
  return col;
}

`;
