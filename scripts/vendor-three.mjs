/** 下载并本地化 Three.js 0.169 + 参考场景需要的 addons（vendor 用） */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';

const CDN = 'https://cdn.jsdelivr.net/npm/three@0.169.0/';
const ROOT = join(process.cwd(), 'public', 'vendor', 'three');

const seeds = [
  'build/three.module.min.js',
  'examples/jsm/postprocessing/EffectComposer.js',
  'examples/jsm/postprocessing/RenderPass.js',
  'examples/jsm/postprocessing/UnrealBloomPass.js',
  'examples/jsm/postprocessing/OutputPass.js',
  'examples/jsm/postprocessing/ShaderPass.js',
  'examples/jsm/postprocessing/MaskPass.js',
  'examples/jsm/shaders/CopyShader.js',
  'examples/jsm/shaders/LuminosityHighPassShader.js',
  'examples/jsm/shaders/OutputShader.js',
];

const seen = new Set();
const queue = [...seeds];

while (queue.length) {
  const rel = queue.shift();
  if (seen.has(rel)) continue;
  seen.add(rel);
  const url = CDN + rel;
  const res = await fetch(url);
  if (!res.ok) {
    console.error('FAIL', rel, res.status);
    continue;
  }
  const text = await res.text();
  const out = join(ROOT, rel);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, text);
  console.log('saved', rel, text.length);
  for (const m of text.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
    const imp = m[1];
    if (imp === 'three' || imp.startsWith('three/')) continue;
    if (imp.startsWith('.')) {
      const abs = posix.normalize(posix.join(posix.dirname(rel), imp));
      if (!seen.has(abs)) queue.push(abs);
    } else {
      console.warn('bare import not handled:', imp, 'in', rel);
    }
  }
}
