/**
 * 本地预览服务器（仅开发/截图用，不是正式后端）
 *
 *   node scripts/preview.mjs
 *   → http://127.0.0.1:5180/            静态页面（app.js 未就绪时也能看首屏）
 *   → http://127.0.0.1:5180/preview/tree?mode=dark&count=38   树场景独立预览
 *
 * 同时提供一份内存版 mock API，方便前端在正式后端没起的时候调界面：
 *   MOCK_PHASE=lit node scripts/preview.mjs   直接看点亮态
 */

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = join(ROOT, 'public');
const PORT = Number(process.env.PORT || 5180);
const PHASE = process.env.MOCK_PHASE === 'lit' ? 'lit' : 'growing';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

/* ---------------- mock 数据 ---------------- */

const now = Date.now();
const DEMO_WISHES = [
  '愿今年冬天，想见的人都能见到。',
  '平安夜快乐，谢谢你今年也没有放弃。',
  '希望明年还能一起跨年。',
  '想回家吃一顿妈妈做的饺子。',
  '愿所有的不开心，都在冬天结束。',
  '祝你睡个好觉，做个好梦。',
  '希望我们都能被生活温柔对待。',
  '新的一年，要有勇气做想做的事。',
  '愿你在冬天遇到心软的神。',
  '希望明年这个时候，我们还在彼此身边。',
  '祝你平安，不止平安夜。',
  '愿有一个人，愿意为你留一盏灯。',
  '希望所有的等待，最后都有回音。',
  '冬天很冷，但你要一直热乎乎的。',
  '愿你拥有一个被爱包围的冬天。',
  '祝我们，都好在冬天。',
  '希望你今年的遗憾，明年都能补上。',
  '愿你被生活善待，也学会善待自己。',
  '希望有一天，我们不用隔着屏幕说晚安。',
  '祝你发财，也祝你快乐。',
  '愿你想去的地方，都有人陪。',
  '希望明年面试顺利，拿到想要的 offer。',
  '愿你遇见的人，都值得你温柔。',
  '冬天快乐，记得多穿点。',
  '希望你不再失眠，也不再想他。',
  '愿我们的友谊比圣诞树还长。',
  '祝你今年所有的眼泪，都是喜极而泣。',
  '希望明年今日，我们都有好消息。',
  '愿你永远有重新开始的勇气。',
  '祝你被这个世界温柔以待。',
  '希望我们都能过个好年。',
  '愿你在冷风中，也有人握紧你的手。',
  '祝你平安喜乐，万事胜意。',
  '希望明年可以一起看一场雪。',
  '愿你身边永远有人陪。',
  '祝你今年冬天，暖一点。',
  '希望我们都不再错过。',
  '愿你被爱，也懂得爱自己。',
];

const SHAPES = ['ball', 'star', 'bell', 'candy', 'snowflake'];
const COLORS = ['gold', 'ice', 'pearl', 'rose', 'pine', 'crimson'];
const NAMES = ['小粉', '阿枝', '木木', '陈小满', '一颗糖', '小周', '梨梨', '老王', '阿泽', '豆豆'];

let seq = 0;
const ornaments = DEMO_WISHES.map((wish, i) => ({
  id: `o_demo_${i}`,
  slot: i,
  shape: SHAPES[i % SHAPES.length],
  color: COLORS[(i * 5) % COLORS.length],
  wish,
  name: NAMES[i % NAMES.length],
  at: now - (38 - i) * 3600_000,
}));
seq = ornaments.length;

const state = () => ({
  site: {
    title: process.env.SITE_TITLE || '平安夜 · 祝福树',
    hostName: process.env.HOST_NAME || '',
    startAt: now - 16 * 86400_000,
    lightAt: PHASE === 'lit' ? now - 3600_000 : now + 19 * 86400_000,
  },
  now: Date.now(),
  phase: PHASE,
  growth: PHASE === 'lit' ? 1 : 0.06,
  total: ornaments.length,
  witnessed: PHASE === 'lit' ? 128 : 0,
  ornaments: ornaments.map(({ wish, name, ...rest }) => rest),
  myWish: PHASE === 'lit' ? ornaments[0] : null,
  wishes: PHASE === 'lit' ? ornaments : null,
  mine: [],
});

/* ---------------- 虚拟预览页 ---------------- */

const TREE_PREVIEW = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Tree preview</title>
<style>
  html,body{margin:0;height:100%;background:#040a16;overflow:hidden}
  #c{display:block;width:100%;height:100%}
  .bar{position:fixed;left:12px;top:12px;z-index:9;display:flex;gap:6px;flex-wrap:wrap;font:12px system-ui;max-width:70vw}
  .bar button{border:1px solid #97b1d75e;background:#091932e6;color:#e3e9f3;border-radius:14px;padding:7px 11px;cursor:pointer}
  .bar .on{background:#273850;border-color:#e0cda8;color:#fff3d8}
</style></head>
<body>
<canvas id="c"></canvas>
<div class="bar">
  <button data-n="38">38</button><button data-n="120">120</button><button data-n="420">420</button>
  <button id="dark">dark</button><button id="lit">lit</button><button id="reveal">reveal</button>
</div>
<script type="module">
import { TreeScene } from '/js/tree.js';
const params = new URLSearchParams(location.search);
const count = Number(params.get('count') || 38);
const mode = params.get('mode') === 'lit' ? 'lit' : 'dark';
const seed = params.get('seed') || 'preview';
const canvas = document.getElementById('c');
const SHAPES=['ball','star','bell','candy','snowflake'];
const COLORS=['gold','ice','pearl','rose','pine','crimson'];
const list = Array.from({length:count},(_,i)=>({id:'x'+i,slot:i,shape:SHAPES[i%5],color:COLORS[(i*5)%6]}));
const tree = new TreeScene(canvas,{mode,growth:0.06,seed,onOrnamentClick:(id)=>console.log('click',id)});
tree.setOrnaments(list);
window.__tree = tree;
document.querySelector('#dark').onclick=()=>{tree.setMode('dark');document.querySelectorAll('.bar button').forEach(b=>b.classList.toggle('on',b.id==='dark'))};
document.querySelector('#lit').onclick=()=>{tree.setMode('lit');};
document.querySelector('#reveal').onclick=()=>{tree.playReveal({duration:9000})};
document.querySelectorAll('[data-n]').forEach(b=>b.onclick=()=>{
  const n=Number(b.dataset.n);const arr=Array.from({length:n},(_,i)=>({id:'x'+i,slot:i,shape:SHAPES[i%5],color:COLORS[(i*5)%6]}));
  tree.setOrnaments(arr);
});
</script>
</body></html>`;

/* ---------------- 服务器 ---------------- */

const readBody = (req) =>
  new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => resolve(data));
  });

const sendJson = (res, data, code = 200) => {
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(data));
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = decodeURIComponent(url.pathname);

  try {
    if (pathname === '/preview/tree') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(TREE_PREVIEW);
      return;
    }

    if (pathname.startsWith('/api/')) {
      if (pathname === '/api/session') {
        sendJson(res, { cid: 'demo' + '0'.repeat(28), token: 'demo-token' });
        return;
      }
      if (pathname === '/api/state') {
        const s = state();
        const mine = ornaments.slice(0, 1).map((o) => ({ ...o, wish: o.wish + '（我的）' }));
        sendJson(res, { ...s, mine: PHASE === 'growing' ? mine : s.mine });
        return;
      }
      if (pathname === '/api/wish' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}');
        const o = {
          id: `o_demo_${seq++}`,
          slot: ornaments.length,
          shape: body.shape || 'ball',
          color: body.color || 'gold',
          wish: String(body.wish || '').slice(0, 60),
          name: String(body.name || '').slice(0, 12),
          at: Date.now(),
        };
        ornaments.push(o);
        sendJson(res, { ok: true, total: ornaments.length, mineCount: 1, phase: PHASE, ornament: o }, 201);
        return;
      }
      if (pathname === '/api/witness') {
        sendJson(res, { ordinal: 129, witnessed: 129 });
        return;
      }
      if (pathname === '/api/health') {
        sendJson(res, { ok: true, phase: PHASE, now: Date.now(), total: ornaments.length });
        return;
      }
      sendJson(res, { error: { code: 'NOT_FOUND', message: 'mock: not found' } }, 404);
      return;
    }

    let rel = pathname === '/' ? '/index.html' : pathname;
    const file = normalize(join(PUBLIC, rel));
    if (!file.startsWith(PUBLIC)) {
      res.writeHead(403);
      res.end('forbidden');
      return;
    }
    if (!existsSync(file)) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('not found: ' + rel);
      return;
    }
    const buf = await readFile(file);
    res.writeHead(200, {
      'content-type': MIME[extname(file)] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(buf);
  } catch (err) {
    console.error(err);
    res.writeHead(500);
    res.end('preview error');
  }
});

server.listen(PORT, () => {
  console.log(`preview  http://127.0.0.1:${PORT}/  (MOCK_PHASE=${PHASE})`);
  console.log(`tree     http://127.0.0.1:${PORT}/preview/tree?mode=dark&count=38`);
});
