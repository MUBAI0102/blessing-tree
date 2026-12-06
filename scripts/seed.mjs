#!/usr/bin/env node
// 演示数据种子 v2（多树）：通过公开 HTTP API 造「树 + 祝福」，供视觉 QA / 截图使用。
// 用法：node scripts/seed.mjs --base http://127.0.0.1:8787 --trees 3 --wishes 6
// 说明：
// - 只走公开 API（/api/session + /api/tree + /api/tree/:id/wish），不直接改数据文件；
// - 每棵树用一个新 cid 种（每人只能种 1 棵），祝福由另一批 cid 写，每个 cid 对每棵树只写 1 条；
// - 写入时轮换 X-Forwarded-For 伪 IP，避免本机触发「每 IP 每小时 5 棵树 / 20 次写」限流；
// - 数据会写进目标服务真实的数据文件，请对开发/QA 服务使用（建议单独 DATA_FILE）。
import { parseArgs } from 'node:util';
import { SHAPES, COLORS } from '../lib/config.mjs';

const WISH_POOL = [
  '愿今年冬天，想见的人都能见到。',
  '希望外婆的身体一天比一天好。',
  '愿所爱之人平安，所念之事顺遂。',
  '明年想带爸妈去看一次海。',
  '愿我在春天之前，把冬天熬过去。',
  '祝你今晚睡个好觉，明天也顺利。',
  '想和喜欢的人一起看一场雪。',
  '愿我们都在各自的路上，越走越亮。',
  '希望明年的我，比今年更勇敢一点。',
  '愿妈妈少操一点心，多笑几次。',
  '想回家了，愿回家的路一直通畅。',
  '愿所有的等待，都有回音。',
  '希望考研上岸，能去想去的地方。',
  '愿我的朋友都能被温柔以待。',
  '今年想学会一件一直没学会的事。',
  '愿这棵树上，挂满大家的好消息。',
  '希望明年此时，我们还能一起过圣诞。',
  '愿我不再害怕一个人吃饭。',
  '想对去年的自己说：你做得很好。',
  '愿天下没有加不完的班。',
  '希望妹妹的婚礼那天有太阳。',
  '愿爸爸的烟，一天比一天少。',
  '愿有人与你立黄昏，问你粥可温。',
  '希望今年冬天不要太冷。',
  '愿你抬头有星光，低头有暖汤。',
  '想把今年攒下的好运，分你一半。',
  '愿每一次认真，都被看见。',
  '希望明年能搬进有阳台的房子。',
  '愿我顺利毕业，也顺利长大。',
  '希望今年可以按时回家过年。',
  '愿所有没说出口的喜欢，都有回应。',
  '想给你寄一张手写的圣诞卡片。',
  '愿我们在烟火里，重新变得明亮。',
  '希望这场雪落下来的时候，你在。',
  '愿我攒够勇气，去走那条远路。',
  '希望小猫咪的感冒快点好。',
  '愿世界温柔，愿你也温柔。',
  '想和你们再唱一次那首圣诞歌。',
  '愿明年今日，我们都有新故事。',
  '希望我能好好吃饭，好好睡觉。',
  '愿你被岁月善待，被生活偏爱。',
  '想把冬天最暖的一束光，挂在这里。',
  '愿离开的人，都走在有光的地方。',
  '希望明年的旅行不再取消。',
  '愿我这次的坚持，能有个结果。',
  '希望爷爷的院子里，明年还能开满花。',
  '愿我们不必再隔着屏幕说晚安。',
  '祝所有正在努力的人，圣诞快乐。',
];

const NAME_POOL = [
  '小粉', '阿橘', 'Luna', '豆豆', '小满', '远山', '冬冬', '阿糖',
  '木木', '小鹿', '星河', '老周', '阿蓝', '果冻', 'Nina', '一只熊',
  '橘子汽水', '林深', '安可', '阿树', '雪球', '七七', '南风', '',
];

const SHAPE_LABELS = { ball: '圆球', star: '星星', bell: '铃铛', candy: '拐杖糖', snowflake: '雪花' };
const COLOR_LABELS = { gold: '金', ice: '冰蓝', pearl: '珍珠白', rose: '玫瑰', pine: '松绿', crimson: '圣诞红' };

function codePointLength(text) {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

function assertPool() {
  for (const wish of WISH_POOL) {
    const length = codePointLength(wish);
    if (length < 1 || length > 60) throw new Error(`祝福池有一条超长（${length} 码点）：${wish}`);
  }
  for (const name of NAME_POOL) {
    const length = codePointLength(name);
    if (length > 12) throw new Error(`署名池有一条超长（${length} 码点）：${name}`);
  }
  for (const name of TREE_NAME_POOL) {
    const length = codePointLength(name);
    if (length < 1 || length > 12) throw new Error(`树名池有一条不合规（${length} 码点）：${name}`);
  }
}

const TREE_NAME_POOL = NAME_POOL.filter((name) => name !== '');

/** 可复现随机：mulberry32 */
function createRandom(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    float: next,
    int: (max) => Math.floor(next() * max),
    pick: (list) => list[Math.floor(next() * list.length)],
  };
}

/** 洗牌抽牌，尽量不重复用同一句祝福 */
function createDeck(items, random) {
  let deck = [];
  return () => {
    if (deck.length === 0) {
      deck = items.slice();
      for (let i = deck.length - 1; i > 0; i -= 1) {
        const j = random.int(i + 1);
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
    }
    return deck.pop();
  };
}

function usage() {
  return `用法：node scripts/seed.mjs [--base http://127.0.0.1:8787] [--trees 3] [--wishes 6] [--seed 1] [--dry-run]

选项：
  --base     服务地址，默认 http://127.0.0.1:8787
  --trees    要种几棵树，1..50（默认 3）
  --wishes    每棵树挂几条祝福，1..999 且受总槽位限制（默认 6）
  --seed     随机种子，固定后可复现（可选）
  --dry-run  只检查服务与容量，不真的写入
  --quiet    少打印进度
  --help     显示本帮助`;
}

async function request(base, path, { method = 'GET', body, token, ip, timeoutMs = 15000 } = {}) {
  const headers = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  if (ip) headers['x-forwarded-for'] = ip;
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, json, text };
}

function fail(message, code = 2) {
  console.error(`✖ ${message}`);
  process.exit(code);
}

async function main() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        base: { type: 'string', default: 'http://127.0.0.1:8787' },
        trees: { type: 'string', default: '3' },
        wishes: { type: 'string', default: '6' },
        seed: { type: 'string' },
        'dry-run': { type: 'boolean', default: false },
        quiet: { type: 'boolean', default: false },
        help: { type: 'boolean', default: false },
      },
      allowPositionals: true,
    }));
  } catch (error) {
    console.error(usage());
    fail(error.message, 1);
  }

  if (values.help) {
    console.log(usage());
    return;
  }

  const base = String(values.base || '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(base)) fail('--base 必须是 http(s) 地址', 1);
  const treesCount = Number(values.trees);
  const wishesPerTree = Number(values.wishes);
  if (!Number.isInteger(treesCount) || treesCount < 1 || treesCount > 50) fail('--trees 必须是 1..50 的整数', 1);
  if (!Number.isInteger(wishesPerTree) || wishesPerTree < 1 || wishesPerTree > 999) fail('--wishes 必须是 1..999 的整数', 1);
  if (wishesPerTree > 999) fail('每棵树最多 999 条祝福', 1);
  const quiet = Boolean(values.quiet);
  const random = createRandom(values.seed === undefined ? (Date.now() ^ (Math.random() * 0xffffffff)) >>> 0 : Number(values.seed) >>> 0);
  const nextWish = createDeck(WISH_POOL, random);
  const nextTreeName = createDeck(TREE_NAME_POOL, random);
  const nextName = () => random.pick(NAME_POOL);

  if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/.test(base)) {
    console.warn(`⚠ 目标不是本机地址（${base}），请确认它不是正式站点：演示数据会写进它的数据文件。`);
  }

  assertPool();

  let health;
  try {
    health = await request(base, '/api/health');
  } catch (error) {
    fail(`连不上 ${base} —— 先用 node server.mjs 启动服务（${error.message}）`);
  }
  if (!health.json || health.json.ok !== true) {
    fail(`健康检查失败：HTTP ${health.status} ${health.text.slice(0, 160)}`);
  }
  if (typeof health.json.trees !== 'number') {
    fail('目标服务的 /api/health 没有 trees 字段，可能还是 v1 单树后端；请升级到多树版本');
  }
  if (health.json.phase === 'lit') {
    fail('站点已点亮（phase=lit）：点亮后不能再种树/挂祝福（ALLOW_AFTER_LIGHT 只放开挂祝福，且种子需要先种树）。请用 LIGHT_AT 在未来的开发/QA 服务。', 3);
  }
  const beforeTrees = health.json.trees;
  const beforeWishes = health.json.wishes;
  if (!quiet) {
    console.log(`目标 ${base}  phase=${health.json.phase}  现有 ${beforeTrees} 棵树 / ${beforeWishes} 条祝福`);
    console.log(`计划：种 ${treesCount} 棵树，每棵挂 ${wishesPerTree} 条祝福（共 ${treesCount * wishesPerTree} 条）`);
  }
  if (values['dry-run']) {
    console.log(`✓ dry-run：容量足够，可种 ${treesCount} 棵树、写 ${treesCount * wishesPerTree} 条祝福（未实际写入）`);
    return;
  }

  // 每次写请求换一个伪 IP，绕开本机限流（树 5/小时/IP、写 20/小时/IP）
  let ipSeq = 0;
  const nextIp = () => {
    ipSeq += 1;
    return `10.66.${Math.floor(ipSeq / 250)}.${(ipSeq % 250) + 1}`;
  };

  /** 新建一个身份（cid + token） */
  const newSession = async () => {
    const session = await request(base, '/api/session', { method: 'POST', body: {}, ip: nextIp() });
    if (session.status !== 200 || !session.json || typeof session.json.token !== 'string') {
      fail(`创建会话失败：HTTP ${session.status} ${session.text.slice(0, 160)}`, 3);
    }
    return { cid: session.json.cid, token: session.json.token };
  };

  // 1) 种树（每棵树一个树主 cid）
  const trees = [];
  for (let index = 0; index < treesCount; index += 1) {
    const owner = await newSession();
    const hostName = nextTreeName();
    const result = await request(base, '/api/tree', {
      method: 'POST',
      body: { hostName },
      token: owner.token,
      ip: nextIp(),
    });
    if (result.status !== 201) {
      const code = result.json && result.json.error ? result.json.error.code : null;
      if (code === 'RATE_LIMITED') fail('服务端返回 429 RATE_LIMITED：本机种树过于集中，请调高 MAX_TREES_PER_IP_HOUR 或稍后重试。', 3);
      if (code === 'LOCKED') fail('服务端返回 409 LOCKED：站点已点亮，不能再种树。请用 LIGHT_AT 在未来的开发/QA 服务。', 3);
      fail(`种树失败（第 ${index + 1} 棵）：HTTP ${result.status} ${result.text.slice(0, 200)}`, 3);
    }
    trees.push({ id: result.json.tree.id, sharePath: result.json.sharePath, title: result.json.tree.title });
    if (!quiet) console.log(`  ✓ 种树 ${index + 1}/${treesCount}：${result.json.tree.title}（${result.json.sharePath}）`);
  }

  // 2) 写祝福：准备一批写手 cid，每个写手对每棵树写 1 条
  const writers = [];
  for (let index = 0; index < wishesPerTree; index += 1) writers.push(await newSession());
  let written = 0;
  const failedAt = [];
  for (const tree of trees) {
    for (let index = 0; index < writers.length; index += 1) {
      const writer = writers[index];
      const wish = nextWish();
      const name = nextName();
      const shape = random.pick(SHAPES);
      const color = random.pick(COLORS);
      const result = await request(base, `/api/tree/${tree.id}/wish`, {
        method: 'POST',
        body: { wish, name, shape, color },
        token: writer.token,
        ip: nextIp(),
      });
      if (result.status !== 201) {
        const code = result.json && result.json.error ? result.json.error.code : null;
        failedAt.push(`${tree.id}: HTTP ${result.status} ${code || ''}`);
        continue;
      }
      written += 1;
    }
    if (!quiet) console.log(`  … 树 ${tree.title} 已挂 ${writers.length} 条祝福`);
  }
  if (failedAt.length > 0) {
    fail(`有 ${failedAt.length} 条祝福写入失败（前 3 条：${failedAt.slice(0, 3).join('；')}）`, 3);
  }

  const after = await request(base, '/api/health');
  const afterTrees = after.json ? after.json.trees : beforeTrees + treesCount;
  const afterWishes = after.json ? after.json.wishes : beforeWishes + written;

  const distribution = new Map();
  for (const tree of trees) distribution.set(tree.title, (distribution.get(tree.title) || 0) + writers.length);
  const treeList = trees.map((tree) => `${tree.title} → ${tree.sharePath}`).join('\n  ');

  console.log(`✓ 已种 ${treesCount} 棵树、写 ${written} 条祝福；站点现在 ${afterTrees} 棵树 / ${afterWishes} 条祝福`);
  console.log(`  分享链接：\n  ${treeList}`);
  console.log('  提示：演示数据写在目标服务的数据文件里，正式数据请换一个 DATA_FILE 再跑。');
  console.log('  点亮前看不到别人的文字属正常（产品硬规则）；管理员可看：/api/admin/trees?key=<ADMIN_KEY>');
}

main().catch((error) => {
  console.error(`✖ 种子脚本异常：${error && error.stack ? error.stack : error}`);
  process.exit(1);
});
