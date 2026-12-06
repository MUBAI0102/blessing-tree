#!/usr/bin/env node
// 后端自测（契约 §2 / §6 / §9 的自动化断言）
// 运行：node scripts/selftest.mjs
// 覆盖：会话/token、创建与校验、点亮前隐私硬规则、点亮后全量、所有权、频率与数量上限、
//       假时间 NOW_OVERRIDE 与 LIGHT_AT 切换、管理接口鉴权与转义、重启持久化、损坏容错、
//       原子写/每日备份、静态服务与安全头、seed.mjs 集成、
//       Upstash Redis REST 存储（读写/重启不丢/跨实例并发不覆盖/CAS 冲突/坏数据容错）、
//       site.title / site.hostName 默认值与「永不为 null」、
//       管理页站点署名（POST /api/admin/site：设置/清除/校验/鉴权/重启/Upstash 持久化/HTML 表单）。
// 实现说明：子进程一律用「文件重定向」而非 pipe 收集输出（受限环境不允许匿名管道），
// 端口由父进程先探一个空闲端口再传给子进程，就绪靠轮询 /api/health。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { openSync, closeSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHAPES, COLORS } from '../lib/config.mjs';
import { UpstashBackend } from '../lib/storage/upstash-backend.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const TMP_ROOT = join(ROOT, '.qa', 'selftest');

let serverSeq = 0;
let ipSeq = 0;
let seedRunSeq = 0;
const running = new Set();
const mockServers = new Set();

/** 每个请求一个独立「伪 IP」，避免测试之间互相触发限流（本机回环对端时 XFF 受信） */
function freshIp() {
  ipSeq += 1;
  return `10.8.${Math.floor(ipSeq / 250)}.${(ipSeq % 250) + 1}`;
}

function cleanEnv() {
  const env = { ...process.env };
  for (const key of [
    'PORT', 'BIND_HOST', 'DATA_FILE', 'DATA_DIR', 'PUBLIC_DIR', 'START_AT', 'LIGHT_AT',
    'NOW_OVERRIDE', 'SITE_TITLE', 'HOST_NAME', 'SECRET', 'ADMIN_KEY', 'ALLOW_AFTER_LIGHT',
    'RATE_LIMIT_PER_HOUR', 'MAX_SLOTS', 'BACKUP_DAILY', 'BACKUP_KEEP_DAYS', 'TRUST_PROXY', 'NODE_ENV',
    'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'UPSTASH_STATE_KEY',
  ]) {
    delete env[key];
  }
  return env;
}

/** 探一个空闲端口交给子进程（受限环境不能靠 pipe 读子进程 stdout） */
function freePort() {
  return new Promise((resolvePort, rejectPort) => {
    const probe = createServer();
    probe.once('error', rejectPort);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = address && typeof address === 'object' ? address.port : null;
      probe.close(() => (port ? resolvePort(port) : rejectPort(new Error('取不到空闲端口'))));
    });
  });
}

function tail(text, limit = 2000) {
  return text.length > limit ? text.slice(-limit) : text;
}

function readFileSafe(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

async function waitHealthy(base, child, timeoutMs = 10000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (child.exitCode !== null) return false;
    try {
      const response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return true;
    } catch {
      /* 还没起来，继续等 */
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 60));
  }
  return false;
}

/**
 * 启动一个测试服务器（父进程分配端口，日志写文件）。
 * @param {Record<string,string>} [overrides]
 */
async function startServer(overrides = {}) {
  serverSeq += 1;
  // 复用同一个 DATA_DIR 用来验证「重启后数据仍在」；否则每个服务器独占目录
  const dataDir = overrides.DATA_DIR ? resolve(ROOT, overrides.DATA_DIR) : join(TMP_ROOT, `srv-${serverSeq}`);
  await mkdir(dataDir, { recursive: true });
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const outFile = join(dataDir, `server-${port}.out.log`);
  const errFile = join(dataDir, `server-${port}.err.log`);
  const env = cleanEnv();
  Object.assign(env, {
    PORT: String(port),
    BIND_HOST: '127.0.0.1',
    DATA_DIR: dataDir,
    SECRET: 'selftest-secret',
    ...overrides,
  });
  const outFd = openSync(outFile, 'w');
  const errFd = openSync(errFile, 'w');
  const child = spawn(process.execPath, [join(ROOT, 'server.mjs')], {
    cwd: ROOT,
    env,
    stdio: ['ignore', outFd, errFd],
  });
  closeSync(outFd);
  closeSync(errFd);
  const handle = {
    child,
    dataDir,
    base,
    port,
    dataFile: overrides.DATA_FILE ? resolve(ROOT, overrides.DATA_FILE) : join(dataDir, 'wishes.json'),
    logs() {
      return { stdout: readFileSafe(outFile), stderr: readFileSafe(errFile) };
    },
    async stop() {
      running.delete(handle);
      if (child.exitCode !== null) return;
      const exited = new Promise((resolveExit) => child.once('exit', resolveExit));
      child.kill('SIGKILL');
      await Promise.race([exited, new Promise((resolveTimeout) => setTimeout(resolveTimeout, 3000))]);
    },
  };
  running.add(handle);
  const healthy = await waitHealthy(base, child);
  if (!healthy) {
    const { stdout, stderr } = handle.logs();
    await handle.stop();
    throw new Error(`服务器未能就绪（${base}）\nstdout:\n${tail(stdout)}\nstderr:\n${tail(stderr)}`);
  }
  return handle;
}

/** 启动一个预期会失败的服务器（用于非法环境变量） */
async function startServerExpectFailure(overrides = {}) {
  serverSeq += 1;
  const dataDir = join(TMP_ROOT, `fail-${serverSeq}`);
  await mkdir(dataDir, { recursive: true });
  const outFile = join(dataDir, 'fail.out.log');
  const errFile = join(dataDir, 'fail.err.log');
  const env = cleanEnv();
  Object.assign(env, { PORT: '0', BIND_HOST: '127.0.0.1', DATA_DIR: dataDir, SECRET: 'selftest-secret', ...overrides });
  const outFd = openSync(outFile, 'w');
  const errFd = openSync(errFile, 'w');
  const child = spawn(process.execPath, [join(ROOT, 'server.mjs')], { cwd: ROOT, env, stdio: ['ignore', outFd, errFd] });
  closeSync(outFd);
  closeSync(errFd);
  const code = await new Promise((resolveExit) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, 8000);
    child.once('exit', (exitCode) => {
      clearTimeout(timer);
      resolveExit(exitCode);
    });
  });
  return { code, stdout: readFileSafe(outFile), stderr: readFileSafe(errFile) };
}

/**
 * HTTP 请求助手。
 * @param {string} base
 * @param {string} path
 * @param {{method?:string, body?:unknown, token?:string, ip?:string|null|undefined, raw?:string, headers?:Record<string,string>}} [options]
 */
async function api(base, path, options = {}) {
  const headers = { accept: 'application/json', ...(options.headers || {}) };
  if ((options.raw !== undefined || options.body !== undefined) && !headers['content-type']) {
    headers['content-type'] = 'application/json';
  }
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  const ip = options.ip === undefined ? freshIp() : options.ip;
  if (ip) headers['x-forwarded-for'] = ip;
  const response = await fetch(`${base}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.raw !== undefined ? options.raw : options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: options.redirect || 'follow',
    signal: AbortSignal.timeout(10000),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, json, text, headers: response.headers, redirected: response.redirected, url: response.url };
}

/** 新建会话 */
async function session(base, cid, ip) {
  const res = await api(base, '/api/session', { method: 'POST', body: cid ? { cid } : {}, ip });
  assert.equal(res.status, 200, `会话创建失败：${res.text}`);
  assert.match(res.json.cid, /^[A-Za-z0-9_-]{16,64}$/);
  assert.match(res.json.token, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  return res.json;
}

async function createWish(base, token, wish, extras = {}, ip) {
  return api(base, '/api/wish', {
    method: 'POST',
    body: { wish, shape: 'ball', color: 'gold', ...extras },
    token,
    ip,
  });
}

function expectError(res, status, code, label) {
  assert.equal(res.status, status, `${label}：期望 HTTP ${status}，实际 ${res.status} body=${res.text.slice(0, 300)}`);
  assert.equal(res.json && res.json.error ? res.json.error.code : null, code, `${label}：错误码不符 body=${res.text.slice(0, 300)}`);
}

const BARE_KEYS = ['at', 'color', 'id', 'shape', 'slot'];
const FULL_KEYS = ['at', 'color', 'id', 'name', 'shape', 'slot', 'wish'];

function assertBareOrnament(item, label) {
  assert.deepEqual(Object.keys(item).sort(), BARE_KEYS, `${label}：裸挂饰只允许 id/slot/shape/color/at，实际 ${JSON.stringify(Object.keys(item))}`);
}

function assertFullOrnament(item, label) {
  assert.deepEqual(Object.keys(item).sort(), FULL_KEYS, `${label}：完整挂饰字段不符，实际 ${JSON.stringify(Object.keys(item))}`);
}

/** 造一个指定数量的合法数据文件内容 */
function fullOrnamentFixture(count) {
  const ornaments = [];
  for (let index = 0; index < count; index += 1) {
    ornaments.push({
      id: `o_${(index + 1).toString(16).padStart(6, '0')}`,
      slot: index,
      shape: SHAPES[index % SHAPES.length],
      color: COLORS[index % COLORS.length],
      wish: `种子愿望 ${index}`,
      name: '',
      at: Date.parse('2026-12-04T16:00:00Z'),
      cid: `seedcid${String(index).padStart(25, '0')}`,
    });
  }
  return { version: 1, nextSlot: count, ornaments, witnesses: [] };
}

function codePointLength(text) {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

// ---------------------------------------------------------------------------

test('会话与身份：cid/token、伪造 token 与自报 cid 不被信任', async () => {
  const srv = await startServer();
  try {
    const anonymous = await api(srv.base, '/api/session', { method: 'POST' });
    assert.equal(anonymous.status, 200);
    assert.match(anonymous.json.cid, /^[0-9a-f]{32}$/, '未指定 cid 时服务端应生成 32 位十六进制 cid');
    assert.equal(typeof anonymous.json.now, 'number', '会话接口也应返回 now（契约 §2）');

    // 客户端自带的本地 cid（randomUUID 去横线）应被原样绑定到 token
    const localCid = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const bound = await session(srv.base, localCid);
    assert.equal(bound.cid, localCid, '合法 cid 应被沿用');
    const created = await createWish(srv.base, bound.token, '用自带 cid 挂的愿望');
    assert.equal(created.status, 201, created.text);
    const state = await api(srv.base, '/api/state', { token: bound.token });
    assert.equal(state.json.mine.length, 1);
    assert.equal(state.json.mine[0].wish, '用自带 cid 挂的愿望');

    // 无 token / 伪造 token / 非 Bearer：写入必须 401
    expectError(await createWish(srv.base, null, '没有身份'), 401, 'UNAUTHORIZED', '无 token 写入');
    expectError(await createWish(srv.base, 'forged.token', '伪造身份'), 401, 'UNAUTHORIZED', '伪造 token 写入');
    expectError(
      await api(srv.base, '/api/wish', { method: 'POST', body: { wish: 'x' }, headers: { authorization: 'Token abc' } }),
      401,
      'UNAUTHORIZED',
      '非 Bearer 认证头',
    );
    // 匿名 GET /api/state 是允许的
    const anonState = await api(srv.base, '/api/state', { token: 'bad.token' });
    assert.equal(anonState.status, 200);
    assert.deepEqual(anonState.json.mine, []);
  } finally {
    await srv.stop();
  }
});

test('创建与校验：长度按码点、枚举白名单、body ≤ 8KB、字段归一化', async () => {
  const srv = await startServer();
  try {
    const owner = await session(srv.base);
    const ok = await createWish(srv.base, owner.token, '愿今年冬天，想见的人都能见到。', { name: '小粉', shape: 'snowflake', color: 'ice' });
    assert.equal(ok.status, 201, ok.text);
    assert.equal(ok.json.ok, true);
    assert.equal(ok.json.ornament.slot, 0);
    assert.equal(ok.json.ornament.shape, 'snowflake');
    assert.equal(ok.json.ornament.color, 'ice');
    assert.equal(ok.json.ornament.name, '小粉');
    assert.equal(ok.json.mineCount, 1);
    assert.equal(ok.json.total, 1);
    assert.equal(ok.json.phase, 'growing');
    assertFullOrnament(ok.json.ornament, '创建回包');

    const invalid = [
      [{}, '缺少 wish'],
      [{ wish: '   ' }, '空白 wish'],
      [{ wish: 'x'.repeat(61) }, '61 个字符'],
      [{ wish: 123 }, 'wish 不是字符串'],
      [{ wish: 'ok', shape: 'skull' }, '非法 shape'],
      [{ wish: 'ok', color: 'black' }, '非法 color'],
      [{ wish: 'ok', color: 'Gold' }, '颜色大小写敏感'],
      [{ wish: 'ok', name: 'x'.repeat(13) }, '13 字署名'],
      [{ wish: 'ok', name: 42 }, 'name 不是字符串'],
    ];
    for (const [body, label] of invalid) {
      const res = await api(srv.base, '/api/wish', { method: 'POST', body, token: owner.token });
      expectError(res, 400, 'BAD_INPUT', label);
    }

    // 码点语义：60 个汉字 / 60 个 emoji 通过，61 个汉字拒绝
    const s60 = await session(srv.base);
    const sixty = await createWish(srv.base, s60.token, '愿'.repeat(60));
    assert.equal(sixty.status, 201, sixty.text);
    assert.equal(codePointLength(sixty.json.ornament.wish), 60);

    const sEmoji = await session(srv.base);
    const emoji = await createWish(srv.base, sEmoji.token, '🌲'.repeat(60));
    assert.equal(emoji.status, 201, emoji.text);
    assert.equal(codePointLength(emoji.json.ornament.wish), 60);

    const s61 = await session(srv.base);
    expectError(await createWish(srv.base, s61.token, '愿'.repeat(61)), 400, 'BAD_INPUT', '61 个汉字');

    // name 12 字通过，控制字符拒绝，换行折叠为空格
    const sName = await session(srv.base);
    const name12 = await createWish(srv.base, sName.token, '署名边界', { name: '一二三四五六七八九十十一' });
    assert.equal(name12.status, 201, name12.text);

    const sCtrl = await session(srv.base);
    expectError(await createWish(srv.base, sCtrl.token, '带\u0000控制字符'), 400, 'BAD_INPUT', '控制字符');

    const sNl = await session(srv.base);
    const multiline = await createWish(srv.base, sNl.token, '愿\n你 好', { name: '小 满' });
    assert.equal(multiline.status, 201, multiline.text);
    assert.equal(multiline.json.ornament.wish, '愿 你 好');
    assert.equal(multiline.json.ornament.name, '小 满');

    // body 上限 8KB / 非 JSON / JSON 非对象
    const sBig = await session(srv.base);
    const huge = '{"wish":"' + 'x'.repeat(9000) + '"}';
    expectError(await api(srv.base, '/api/wish', { method: 'POST', raw: huge, token: sBig.token }), 400, 'BAD_INPUT', '超大 body');
    expectError(await api(srv.base, '/api/wish', { method: 'POST', raw: '{', token: sBig.token }), 400, 'BAD_INPUT', '非法 JSON');
    expectError(await api(srv.base, '/api/wish', { method: 'POST', raw: '[]', token: sBig.token }), 400, 'BAD_INPUT', '数组 body');
  } finally {
    await srv.stop();
  }
});

test('点亮前隐私硬规则：state 绝不下发他人 wish/name/cid，本人 mine 含文字', async () => {
  const srv = await startServer({ SITE_TITLE: '隐私测试树', HOST_NAME: '发起人小粉' });
  try {
    const a = await session(srv.base);
    const b = await session(srv.base);
    const textA = '秘密甲·只有我自己看得到';
    const textB = '秘密乙·点亮前不该出现在任何响应里';
    const nameA = '甲同学';
    const nameB = '乙同学';
    assert.equal((await createWish(srv.base, a.token, textA, { name: nameA })).status, 201);
    assert.equal((await createWish(srv.base, b.token, textB, { name: nameB })).status, 201);

    const stateA = await api(srv.base, '/api/state', { token: a.token });
    assert.equal(stateA.status, 200);
    assert.equal(stateA.json.site.title, '隐私测试树');
    assert.equal(stateA.json.site.hostName, '发起人小粉');
    assert.equal(stateA.json.phase, 'growing');
    assert.equal(stateA.json.total, 2);
    assert.equal(stateA.json.witnessed, 0);
    assert.equal(stateA.json.wishes, null, '点亮前 wishes 必须是 null');
    assert.equal(stateA.json.ornaments.length, 2);
    for (const item of stateA.json.ornaments) assertBareOrnament(item, '他人裸挂饰');
    assert.equal(stateA.json.mine.length, 1);
    assert.equal(stateA.json.mine[0].wish, textA);
    assert.equal(stateA.json.mine[0].name, nameA);
    assertFullOrnament(stateA.json.mine[0], 'mine');

    // 硬规则：响应体里不能出现乙的任何文字/署名，也不能出现任何 cid
    assert.ok(!stateA.text.includes(textB), '点亮前泄漏了他人 wish！');
    assert.ok(!stateA.text.includes(nameB), '点亮前泄漏了他人 name！');
    assert.ok(!stateA.text.includes(b.cid), '响应里出现了他人 cid！');
    assert.ok(!stateA.text.includes(a.cid), '响应里出现了本人 cid！');
    assert.ok(!stateA.text.includes('"cid"'), '响应里出现了 cid 字段！');
    assert.ok(!JSON.stringify(stateA.json.ornaments).includes(textA), 'ornaments 里不应有本人文字');

    // 匿名访问同样没有任何文字
    const anon = await api(srv.base, '/api/state');
    assert.deepEqual(anon.json.mine, []);
    assert.equal(anon.json.wishes, null);
    for (const item of anon.json.ornaments) assertBareOrnament(item, '匿名裸挂饰');
    assert.ok(!anon.text.includes(textA) && !anon.text.includes(textB), '匿名响应泄漏了愿望文字！');
    assert.ok(!anon.text.includes(a.cid) && !anon.text.includes(b.cid), '匿名响应泄漏了 cid！');

    const health = await api(srv.base, '/api/health');
    assert.ok(!health.text.includes(textA) && !health.text.includes(textB), 'health 泄漏了文字！');
    assert.deepEqual(Object.keys(health.json).sort(), ['now', 'ok', 'phase', 'total']);

    // 乙视角：mine 是乙自己的，看不到甲
    const stateB = await api(srv.base, '/api/state', { token: b.token });
    assert.equal(stateB.json.mine.length, 1);
    assert.equal(stateB.json.mine[0].wish, textB);
    assert.ok(!stateB.text.includes(textA), '点亮前泄漏了他人 wish（乙视角）！');
  } finally {
    await srv.stop();
  }
});

test('点亮后：wishes 全量、ornaments 与 wishes 内容一致、写操作 409 LOCKED', async () => {
  const srv = await startServer();
  let lit;
  try {
    const a = await session(srv.base);
    const b = await session(srv.base);
    const textA = '点亮后要一起看的甲愿望';
    const textB = '点亮后要一起看的乙愿望';
    assert.equal((await createWish(srv.base, a.token, textA, { name: '甲' })).status, 201);
    assert.equal((await createWish(srv.base, b.token, textB, { name: '乙' })).status, 201);
    const createdA = await api(srv.base, '/api/state', { token: a.token });
    const idA = createdA.json.mine[0].id;
    await srv.stop();

    lit = await startServer({ LIGHT_AT: '2026-12-05T20:00:00+08:00', DATA_DIR: srv.dataDir });
    const state = await api(lit.base, '/api/state');
    assert.equal(state.json.phase, 'lit');
    assert.equal(state.json.growth, 1);
    assert.equal(state.json.total, 2);
    assert.equal(state.json.wishes.length, 2);
    const texts = state.json.wishes.map((item) => item.wish).sort();
    assert.deepEqual(texts, [textA, textB].sort());
    for (const item of state.json.wishes) assertFullOrnament(item, '点亮后 wishes');
    assert.equal(state.json.ornaments.length, state.json.wishes.length);
    const bySlot = (list) => [...list].sort((x, y) => x.slot - y.slot);
    assert.deepEqual(bySlot(state.json.ornaments), bySlot(state.json.wishes), '点亮后 ornaments 与 wishes 内容应一致');
    assert.ok(!state.text.includes(a.cid) && !state.text.includes(b.cid), '点亮后仍不应出现 cid');
    assert.equal(state.json.mine.length, 0, '匿名请求 mine 为空');

    // 点亮后默认锁定写操作
    expectError(await createWish(lit.base, a.token, '点亮后还想挂'), 409, 'LOCKED', '点亮后 POST');
    expectError(await api(lit.base, `/api/wish/${idA}`, { method: 'PATCH', body: { wish: '改一下' }, token: a.token }), 409, 'LOCKED', '点亮后 PATCH');
    expectError(await api(lit.base, `/api/wish/${idA}`, { method: 'DELETE', token: a.token }), 409, 'LOCKED', '点亮后 DELETE');

    // POST /api/witness：按 cid 去重，返回第几位
    const w1 = await api(lit.base, '/api/witness', { method: 'POST', token: a.token });
    assert.equal(w1.status, 200, w1.text);
    assert.equal(w1.json.ordinal, 1);
    assert.equal(w1.json.witnessed, 1);
    assert.equal(typeof w1.json.now, 'number', '所有接口都返回 now（契约 §2）');
    const w1again = await api(lit.base, '/api/witness', { method: 'POST', token: a.token });
    assert.equal(w1again.json.ordinal, 1, '同一 cid 重复见证应幂等');
    assert.equal(w1again.json.witnessed, 1, '同一 cid 重复见证不应增加人数');
    const w2 = await api(lit.base, '/api/witness', { method: 'POST', token: b.token });
    assert.equal(w2.json.ordinal, 2);
    assert.equal(w2.json.witnessed, 2);
    const afterWitness = await api(lit.base, '/api/state');
    assert.equal(afterWitness.json.witnessed, 2);
    expectError(await api(lit.base, '/api/witness', { method: 'POST' }), 401, 'UNAUTHORIZED', '见证未带 token');

    // ALLOW_AFTER_LIGHT=1：只放开「挂祝福」，PATCH/DELETE 仍锁定（契约 §6.4）
    const loose = await startServer({ LIGHT_AT: '2026-12-05T20:00:00+08:00', ALLOW_AFTER_LIGHT: '1', DATA_DIR: srv.dataDir });
    try {
      const c = await session(loose.base);
      const late = await createWish(loose.base, c.token, '点亮后新访客挂的祝福');
      assert.equal(late.status, 201, late.text);
      assert.equal(late.json.phase, 'lit');
      expectError(await api(loose.base, `/api/wish/${late.json.ornament.id}`, { method: 'PATCH', body: { wish: 'x' }, token: c.token }), 409, 'LOCKED', '放开写入后 PATCH');
      const restarted = await api(loose.base, '/api/state');
      assert.equal(restarted.json.witnessed, 2, '重启后见证人数应保留');
      assert.equal(restarted.json.total, 3);
    } finally {
      await loose.stop();
    }
  } finally {
    if (lit) await lit.stop();
  }
});

test('所有权：他人 token 不能改删、body 里的伪 cid 被忽略、本人可改删', async () => {
  const srv = await startServer();
  try {
    const a = await session(srv.base);
    const b = await session(srv.base);
    const created = await createWish(srv.base, a.token, '甲的愿望');
    assert.equal(created.status, 201);
    const idA = created.json.ornament.id;

    expectError(await api(srv.base, `/api/wish/${idA}`, { method: 'PATCH', body: { wish: '被乙改了' }, token: b.token }), 404, 'NOT_FOUND', '乙改甲的愿望');
    expectError(await api(srv.base, `/api/wish/${idA}`, { method: 'DELETE', token: b.token }), 404, 'NOT_FOUND', '乙删甲的愿望');
    const stillThere = await api(srv.base, '/api/state', { token: a.token });
    assert.equal(stillThere.json.total, 1);
    assert.equal(stillThere.json.mine[0].wish, '甲的愿望');

    // body 里自报 cid=甲，实际仍应归乙（服务端只认 token）
    const spoof = await api(srv.base, '/api/wish', { method: 'POST', body: { wish: '乙挂着甲的 cid', cid: a.cid }, token: b.token });
    assert.equal(spoof.status, 201, spoof.text);
    const stateA = await api(srv.base, '/api/state', { token: a.token });
    const stateB = await api(srv.base, '/api/state', { token: b.token });
    assert.equal(stateA.json.mine.length, 1, '伪造 cid 不应该写进甲名下');
    assert.equal(stateB.json.mine.length, 1, '伪造 cid 的愿望应归乙');
    assert.equal(stateB.json.mine[0].wish, '乙挂着甲的 cid');

    // 本人 PATCH / DELETE
    const patched = await api(srv.base, `/api/wish/${idA}`, { method: 'PATCH', body: { wish: '甲改了自己的愿望', shape: 'star' }, token: a.token });
    assert.equal(patched.status, 200, patched.text);
    assert.equal(patched.json.ornament.wish, '甲改了自己的愿望');
    assert.equal(patched.json.ornament.shape, 'star');
    assertFullOrnament(patched.json.ornament, 'PATCH 回包');
    expectError(await api(srv.base, `/api/wish/${idA}`, { method: 'PATCH', body: { wish: '' }, token: a.token }), 400, 'BAD_INPUT', 'PATCH 空 wish');
    expectError(await api(srv.base, `/api/wish/${idA}`, { method: 'PATCH', body: {}, token: a.token }), 400, 'BAD_INPUT', 'PATCH 无字段');
    expectError(await api(srv.base, `/api/wish/${idA}`, { method: 'PATCH', body: { wish: 'x' } }), 401, 'UNAUTHORIZED', 'PATCH 无 token');
    expectError(await api(srv.base, '/api/wish/o_nope', { method: 'DELETE', token: a.token }), 404, 'NOT_FOUND', '删除不存在的 id');

    const deleted = await api(srv.base, `/api/wish/${idA}`, { method: 'DELETE', token: a.token });
    assert.equal(deleted.status, 200, deleted.text);
    assert.equal(deleted.json.ok, true);
    assert.equal(deleted.json.total, 1);
    const finalState = await api(srv.base, '/api/state', { token: a.token });
    assert.equal(finalState.json.mine.length, 0);
  } finally {
    await srv.stop();
  }
});

test('数量与频率上限：每 cid 1 条、槽位不复用、每 IP 20/小时（可配）', async () => {
  const srv = await startServer({ RATE_LIMIT_PER_HOUR: '1000' });
  try {
    const c = await session(srv.base);
    const first = await createWish(srv.base, c.token, '第一条祝福');
    assert.equal(first.status, 201, first.text);
    assert.equal(first.json.mineCount, 1);
    const blocked = await createWish(srv.base, c.token, '同一个 cid 的第二条祝福');
    expectError(blocked, 409, 'LIMIT_REACHED', '每个 cid 的第 2 条祝福');
    assert.equal(blocked.json.error.message, '每位访客最多挂 1 个祝福', 'LIMIT_REACHED 文案应说明每人 1 条');

    // 槽位不复用：删掉后重新挂，slot 继续往后走（删光后当前条数为 0，允许再挂 1 条）
    const d = await session(srv.base);
    const dFirst = await createWish(srv.base, d.token, '先挂一条');
    const firstSlot = dFirst.json.ornament.slot;
    assert.equal((await api(srv.base, `/api/wish/${dFirst.json.ornament.id}`, { method: 'DELETE', token: d.token })).status, 200);
    const dSecond = await createWish(srv.base, d.token, '删掉再挂一条');
    assert.ok(dSecond.json.ornament.slot > firstSlot, `槽位不应复用：${firstSlot} → ${dSecond.json.ornament.slot}`);
  } finally {
    await srv.stop();
  }

  // 限流：3 次/小时，第 4 个不同 cid 被 429；换 IP 不受影响；校验失败不占额度
  const limited = await startServer({ RATE_LIMIT_PER_HOUR: '3' });
  try {
    const users = [];
    for (let index = 0; index < 4; index += 1) users.push(await session(limited.base));
    for (let index = 0; index < 3; index += 1) {
      const res = await createWish(limited.base, users[index].token, `限流内 ${index}`, {}, '10.9.9.9');
      assert.equal(res.status, 201, res.text);
    }
    const blocked = await createWish(limited.base, users[3].token, '第 4 个', {}, '10.9.9.9');
    expectError(blocked, 429, 'RATE_LIMITED', '第 4 次写操作');
    assert.ok(Number(blocked.headers.get('retry-after')) > 0, '429 应带 Retry-After');
    const otherIp = await createWish(limited.base, users[3].token, '换一个 IP', {}, '10.9.9.10');
    assert.equal(otherIp.status, 201, '限流应只针对该 IP');

    // 非法请求不消耗额度：先用新 IP 发一次非法请求，再用同一 IP 合法写入（用新 cid，避免每人 1 条上限干扰）
    const extraUser = await session(limited.base);
    expectError(await createWish(limited.base, extraUser.token, '', {}, '10.9.9.11'), 400, 'BAD_INPUT', '非法请求');
    const afterInvalid = await createWish(limited.base, extraUser.token, '非法请求之后仍可写', {}, '10.9.9.11');
    assert.equal(afterInvalid.status, 201, '校验失败不应占用频率额度');
  } finally {
    await limited.stop();
  }

  // 槽位上限 999：已满时 POST 返回 LIMIT_REACHED
  serverSeq += 1;
  const fullDir = join(TMP_ROOT, `full-${serverSeq}`);
  await mkdir(fullDir, { recursive: true });
  const fullFile = join(fullDir, 'wishes.json');
  await writeFile(fullFile, JSON.stringify(fullOrnamentFixture(999)), 'utf8');
  const full = await startServer({ DATA_FILE: fullFile, RATE_LIMIT_PER_HOUR: '1000' });
  try {
    const health = await api(full.base, '/api/health');
    assert.equal(health.json.total, 999);
    const u = await session(full.base);
    expectError(await createWish(full.base, u.token, '树满了'), 409, 'LIMIT_REACHED', '999 槽位已满');
    const state = await api(full.base, '/api/state');
    assertBareOrnament(state.json.ornaments[0], '满树的裸挂饰');
  } finally {
    await full.stop();
  }
});

test('老数据兼容：同 cid 已有 3 条时读取/PATCH/DELETE 正常，只是不能再新增', async () => {
  // 模拟「每 cid 3 条」时代落盘的数据：同一个 cid 已有 3 条祝福
  serverSeq += 1;
  const dir = join(TMP_ROOT, `legacy-${serverSeq}`);
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'wishes.json');
  const legacyCid = 'legacycid' + '0'.repeat(23); // 32 位合法 cid
  const legacy = {
    version: 1,
    nextSlot: 3,
    ornaments: [0, 1, 2].map((slot) => ({
      id: `o_00000${slot + 1}`,
      slot,
      shape: SHAPES[slot % SHAPES.length],
      color: COLORS[slot % COLORS.length],
      wish: `老数据祝福 ${slot}`,
      name: '老访客',
      at: Date.parse('2026-12-05T10:00:00+08:00'),
      cid: legacyCid,
    })),
    witnesses: [],
  };
  await writeFile(file, JSON.stringify(legacy), 'utf8');
  const srv = await startServer({ DATA_FILE: file, RATE_LIMIT_PER_HOUR: '1000' });
  try {
    // 读接口不报错，点亮前仍是裸挂饰
    const anon = await api(srv.base, '/api/state');
    assert.equal(anon.status, 200, '读取老数据不应报错');
    assert.equal(anon.json.total, 3);
    for (const item of anon.json.ornaments) assertBareOrnament(item, '老数据裸挂饰');

    // 老数据本人仍能看到自己的 3 条，且能改、能删
    const owner = await session(srv.base, legacyCid);
    const mine = await api(srv.base, '/api/state', { token: owner.token });
    assert.equal(mine.json.mine.length, 3, '老数据本人的 3 条都应可见');
    const ids = mine.json.mine.map((item) => item.id);

    const patched = await api(srv.base, `/api/wish/${ids[0]}`, { method: 'PATCH', body: { wish: '老数据也能改' }, token: owner.token });
    assert.equal(patched.status, 200, patched.text);
    assert.equal(patched.json.ornament.wish, '老数据也能改');

    const removed = await api(srv.base, `/api/wish/${ids[1]}`, { method: 'DELETE', token: owner.token });
    assert.equal(removed.status, 200, removed.text);
    assert.equal(removed.json.total, 2);

    // 已有 ≥1 条 → 不能再新增（LIMIT_REACHED，文案说明每人 1 条）
    const blocked = await createWish(srv.base, owner.token, '老数据还想再挂');
    expectError(blocked, 409, 'LIMIT_REACHED', '老数据同一 cid 新增');
    assert.equal(blocked.json.error.message, '每位访客最多挂 1 个祝福');

    // 把剩下的也删光后，可以重新挂 1 条（限制的是当前条数，不是历史）
    for (const id of [ids[0], ids[2]]) {
      const res = await api(srv.base, `/api/wish/${id}`, { method: 'DELETE', token: owner.token });
      assert.equal(res.status, 200, res.text);
    }
    assert.equal((await api(srv.base, '/api/state')).json.total, 0);
    const fresh = await createWish(srv.base, owner.token, '清空后重新挂的祝福');
    assert.equal(fresh.status, 201, fresh.text);
    assert.equal(fresh.json.mineCount, 1);
    assert.equal((await api(srv.base, '/api/state')).json.total, 1);
  } finally {
    await srv.stop();
  }
});

test('假时间：growth 精确、NOW_OVERRIDE 切换、LIGHT_AT 未来/过去两种 phase', async () => {
  const START = '2026-12-01T00:00:00+08:00';
  const LIGHT = '2026-12-11T00:00:00+08:00';
  const halfway = await startServer({ START_AT: START, LIGHT_AT: LIGHT, NOW_OVERRIDE: '2026-12-06T00:00:00+08:00' });
  try {
    const state = await api(halfway.base, '/api/state');
    assert.equal(state.json.now, Date.parse('2026-12-06T00:00:00+08:00'), 'NOW_OVERRIDE 应固定服务器时间');
    assert.equal(state.json.phase, 'growing');
    assert.equal(state.json.growth, 0.5, 'growth 应精确为 0.5');
    assert.equal(state.json.site.startAt, Date.parse(START));
    assert.equal(state.json.site.lightAt, Date.parse(LIGHT));
    const health = await api(halfway.base, '/api/health');
    assert.equal(health.json.now, state.json.now);
    assert.equal(health.json.phase, 'growing');

    // 点亮前见证应 409
    const u = await session(halfway.base);
    expectError(await api(halfway.base, '/api/witness', { method: 'POST', token: u.token }), 409, 'LOCKED', '点亮前见证');
  } finally {
    await halfway.stop();
  }

  const beforeStart = await startServer({ START_AT: START, LIGHT_AT: LIGHT, NOW_OVERRIDE: '2026-11-01T00:00:00+08:00' });
  try {
    assert.equal((await api(beforeStart.base, '/api/state')).json.growth, 0);
  } finally {
    await beforeStart.stop();
  }

  const past = await startServer({ START_AT: START, LIGHT_AT: '2026-12-05T20:00:00+08:00' });
  try {
    const state = await api(past.base, '/api/state');
    assert.equal(state.json.phase, 'lit', 'LIGHT_AT 已过应立即点亮');
    assert.equal(state.json.growth, 1);
  } finally {
    await past.stop();
  }

  const atBoundary = await startServer({ LIGHT_AT: '2026-12-24T20:00:00+08:00', NOW_OVERRIDE: '2026-12-24T20:00:00+08:00' });
  try {
    const state = await api(atBoundary.base, '/api/state');
    assert.equal(state.json.phase, 'lit', 'now == LIGHT_AT 即点亮（>=）');
    assert.equal(state.json.growth, 1);
  } finally {
    await atBoundary.stop();
  }

  const justBefore = await startServer({ LIGHT_AT: '2026-12-24T20:00:00+08:00', NOW_OVERRIDE: '2026-12-24T19:59:59+08:00' });
  try {
    const state = await api(justBefore.base, '/api/state');
    assert.equal(state.json.phase, 'growing');
    assert.equal(state.json.growth, 1, '点亮前 growth 仍 clamp 在 1 以内（保留 3 位小数后为 1）');
  } finally {
    await justBefore.stop();
  }

  const defaultSrv = await startServer();
  try {
    assert.equal((await api(defaultSrv.base, '/api/state')).json.phase, 'growing', '默认配置（2026-12-05）应处于 growing');
  } finally {
    await defaultSrv.stop();
  }

  // 非法时间环境变量应快速失败（不带着错误配置上线）
  const bad = await startServerExpectFailure({ LIGHT_AT: '不是时间' });
  assert.equal(bad.code, 1, `非法 LIGHT_AT 应以 1 退出，实际 ${bad.code}`);
  assert.ok(bad.stderr.includes('LIGHT_AT'), `stderr 应提示 LIGHT_AT：${bad.stderr}`);
});

test('管理接口：未配置 ADMIN_KEY 时 /admin 与 /api/admin/* 全部 404', async () => {
  const closed = await startServer();
  try {
    expectError(await api(closed.base, '/api/admin/wishes'), 404, 'NOT_FOUND', '未配置时的管理 JSON');
    const page = await api(closed.base, '/admin?key=whatever');
    assert.equal(page.status, 404, `未配置时 /admin 应 404，实际 ${page.status}`);
    expectError(await api(closed.base, '/api/admin/wish/o_abc123', { method: 'DELETE' }), 404, 'NOT_FOUND', '未配置时的管理删除');
    expectError(await api(closed.base, '/api/admin/site', { method: 'POST', body: { hostName: 'x' } }), 404, 'NOT_FOUND', '未配置时的站点设置');
  } finally {
    await closed.stop();
  }
});

test('管理接口：全量 JSON / HTML 转义 / 删除（含表单 POST）', async () => {
  const adminKey = 'k3y-test-<&>';
  const srv = await startServer({ ADMIN_KEY: adminKey });
  try {
    const a = await session(srv.base);
    const xssWish = '<script>alert(1)</script>';
    const xssName = '"><i>';
    const create1 = await createWish(srv.base, a.token, xssWish, { name: xssName });
    assert.equal(create1.status, 201, create1.text);
    const id1 = create1.json.ornament.id;
    const b = await session(srv.base);
    const create2 = await createWish(srv.base, b.token, '正常愿望');
    assert.equal(create2.status, 201);
    const id2 = create2.json.ornament.id;
    const keyQuery = `key=${encodeURIComponent(adminKey)}`;

    // JSON：点亮前也给全部文字
    const json = await api(srv.base, `/api/admin/wishes?${keyQuery}`);
    assert.equal(json.status, 200, json.text);
    assert.equal(json.json.total, 2);
    const byId = new Map(json.json.wishes.map((item) => [item.id, item]));
    assert.equal(byId.get(id1).wish, xssWish);
    assert.equal(byId.get(id1).name, xssName);
    assert.ok(!json.text.includes(a.cid) && !json.text.includes(b.cid), '管理 JSON 不应含 cid');
    // 也支持 X-Admin-Key 头
    const viaHeader = await api(srv.base, '/api/admin/wishes', { headers: { 'x-admin-key': adminKey } });
    assert.equal(viaHeader.status, 200);
    expectError(await api(srv.base, '/api/admin/wishes'), 401, 'UNAUTHORIZED', '配置了 ADMIN_KEY 但请求不带密钥');
    expectError(await api(srv.base, '/api/admin/wishes?key=wrong'), 401, 'UNAUTHORIZED', '错误管理密钥');

    // HTML：所有用户文字必须转义；服务端文案统一用「祝福」
    const page = await api(srv.base, `/admin?${keyQuery}`);
    assert.equal(page.status, 200, page.text.slice(0, 200));
    assert.match(page.headers.get('content-type') || '', /text\/html/);
    assert.ok(page.text.includes('<th>祝福</th>'), '管理页表头应为「祝福」');
    assert.ok(!page.text.includes('<th>愿望</th>'), '管理页不应再出现「愿望」表头');
    assert.ok(page.text.includes('条祝福'), '管理页计数文案应为「条祝福」');
    assert.ok(page.text.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'HTML 里的 wish 必须转义');
    assert.ok(!page.text.includes('<script>alert(1)</script>'), 'HTML 里出现了未转义的 <script>！');
    assert.ok(!page.text.includes(xssName), 'HTML 里出现了未转义的署名！');
    assert.ok(page.text.includes('&quot;&gt;&lt;i&gt;'), '署名里的引号也要转义');
    assert.ok(page.text.includes('平安夜 · 祝福树'), '管理页应显示站点标题');

    const wrongPage = await api(srv.base, '/admin?key=wrong');
    assert.equal(wrongPage.status, 401, `错误密钥访问 /admin 应 401，实际 ${wrongPage.status}`);
    assert.ok(!wrongPage.text.includes(xssWish), '401 页面不应泄漏内容');
    assert.equal((await api(srv.base, '/admin')).status, 401);

    // 管理删除：DELETE JSON 接口 + HTML 表单 POST
    const del = await api(srv.base, `/api/admin/wish/${id1}?${keyQuery}`, { method: 'DELETE' });
    assert.equal(del.status, 200, del.text);
    assert.equal(del.json.total, 1);
    const afterDelete = await api(srv.base, '/api/state');
    assert.equal(afterDelete.json.total, 1);
    assert.ok(!afterDelete.text.includes(xssWish));

    const viaForm = await api(srv.base, `/api/admin/wish/${id2}?${keyQuery}`, { method: 'POST' });
    assert.equal(viaForm.status, 200, viaForm.text);
    assert.equal(viaForm.json.total, 0);
    expectError(await api(srv.base, `/api/admin/wish/${id2}?${keyQuery}`, { method: 'DELETE' }), 404, 'NOT_FOUND', '删除不存在的愿望');
    expectError(await api(srv.base, `/api/admin/wish/${id2}?key=wrong`, { method: 'DELETE' }), 401, 'UNAUTHORIZED', '错误密钥删除');
  } finally {
    await srv.stop();
  }
});

test('持久化：重启不丢、token 无状态可用、损坏文件容错、每日备份', async () => {
  const srv = await startServer();
  let restarted;
  try {
    const a = await session(srv.base);
    const b = await session(srv.base);
    assert.equal((await createWish(srv.base, a.token, '第一个祝福', { name: '小粉' })).status, 201);
    assert.equal((await createWish(srv.base, b.token, '第二个祝福')).status, 201);
    const token = a.token;
    const dataFile = srv.dataFile;
    await srv.stop();

    let disk = JSON.parse(await readFile(dataFile, 'utf8'));
    assert.equal(disk.ornaments.length, 2, '落盘的 JSON 应有 2 条记录');
    assert.equal(disk.nextSlot, 2);

    restarted = await startServer({ DATA_DIR: srv.dataDir });
    const state = await api(restarted.base, '/api/state', { token });
    assert.equal(state.json.total, 2, '重启后数据应仍在');
    assert.equal(state.json.mine.length, 1, '重启后同一 token 仍能认出本人（token 无状态）');
    const patched = await api(restarted.base, `/api/wish/${state.json.mine[0].id}`, { method: 'PATCH', body: { wish: '重启后改的' }, token });
    assert.equal(patched.status, 200, patched.text);

    // 文件始终是合法 JSON；有每日备份；没有残留 tmp
    disk = JSON.parse(await readFile(dataFile, 'utf8'));
    assert.equal(disk.ornaments.length, 2);
    const files = await readdir(srv.dataDir);
    const backups = files.filter((name) => name.endsWith('.bak'));
    assert.ok(backups.length >= 1, `应有每日备份文件，实际目录：${files.join(', ')}`);
    const backupJson = JSON.parse(await readFile(join(srv.dataDir, backups[0]), 'utf8'));
    assert.ok(Array.isArray(backupJson.ornaments), '备份文件应是合法 JSON');
    assert.ok(!files.some((name) => name.endsWith('.tmp')), `不应残留 tmp 文件：${files.join(', ')}`);
  } finally {
    await srv.stop();
    if (restarted) await restarted.stop();
  }

  // 损坏文件：改名 .corrupt-* 后以空数据启动，不阻塞上线
  serverSeq += 1;
  const corruptDir = join(TMP_ROOT, `corrupt-${serverSeq}`);
  await mkdir(corruptDir, { recursive: true });
  const corruptFile = join(corruptDir, 'wishes.json');
  await writeFile(corruptFile, '{ this is not json', 'utf8');
  const tolerant = await startServer({ DATA_FILE: corruptFile });
  try {
    const health = await api(tolerant.base, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);
    assert.equal(health.json.total, 0, '损坏文件应以空数据启动');
    const names = await readdir(corruptDir);
    assert.ok(names.some((name) => name.startsWith('wishes.json.corrupt-')), `损坏文件应被改名保留：${names.join(', ')}`);
    const u = await session(tolerant.base);
    assert.equal((await createWish(tolerant.base, u.token, '损坏之后还能正常用')).status, 201);
  } finally {
    await tolerant.stop();
  }

  // 部分脏数据：丢弃非法记录但保留合法记录
  serverSeq += 1;
  const dirtyDir = join(TMP_ROOT, `dirty-${serverSeq}`);
  await mkdir(dirtyDir, { recursive: true });
  const dirtyFile = join(dirtyDir, 'wishes.json');
  const fixture = fullOrnamentFixture(1);
  fixture.ornaments.push({ id: 'bad id', slot: 99, shape: 'ball', color: 'gold', wish: 'x' });
  fixture.ornaments.push({ id: 'o_999999', slot: 100, shape: 'skull', color: 'gold', wish: 'x' });
  await writeFile(dirtyFile, JSON.stringify(fixture), 'utf8');
  const dirty = await startServer({ DATA_FILE: dirtyFile });
  try {
    assert.equal((await api(dirty.base, '/api/health')).json.total, 1, '只保留合法记录');
  } finally {
    await dirty.stop();
  }
});

test('静态服务：SPA 回退、MIME、安全头与 CSP、目录穿越防护', async () => {
  serverSeq += 1;
  const staticDir = join(TMP_ROOT, `static-${serverSeq}`);
  await mkdir(join(staticDir, 'js'), { recursive: true });
  await writeFile(join(staticDir, 'index.html'), '<!doctype html><title>INDEX_MARKER</title><p>树</p>', 'utf8');
  await writeFile(join(staticDir, 'style.css'), 'body{background:#040a16}', 'utf8');
  await writeFile(join(staticDir, 'js', 'app.js'), 'export const x = 1;', 'utf8');

  const srv = await startServer({ PUBLIC_DIR: staticDir });
  try {
    const home = await api(srv.base, '/');
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type') || '', /text\/html; charset=utf-8/);
    assert.ok(home.text.includes('INDEX_MARKER'));
    assert.equal(home.headers.get('cache-control'), 'no-store', '所有响应都应 no-store');
    assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(
      home.headers.get('content-security-policy'),
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
      'CSP 必须与契约完全一致',
    );

    const css = await api(srv.base, '/style.css');
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type') || '', /text\/css/);
    assert.equal(css.text, 'body{background:#040a16}');

    const js = await api(srv.base, '/js/app.js');
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type') || '', /text\/javascript/);

    // 未知路径回退 index.html（契约 §6.7）
    const fallback = await api(srv.base, '/some/unknown/page');
    assert.equal(fallback.status, 200);
    assert.ok(fallback.text.includes('INDEX_MARKER'));

    // 未知 /api 不回落，返回 JSON 404
    expectError(await api(srv.base, '/api/nope'), 404, 'NOT_FOUND', '未知 API');

    // 目录穿越必须被挡住：在静态根之外放一个「秘密文件」，尝试用 ..\ 读它
    // （Windows 上反斜杠是路径分隔符，%5c 编码后不会被 URL 规范化掉，正好触发服务器的越界判断）
    await writeFile(join(TMP_ROOT, 'outside-secret.txt'), 'OUTSIDE_SECRET', 'utf8');
    const traversal = await api(srv.base, '/..%5coutside-secret.txt');
    assert.ok(!traversal.text.includes('OUTSIDE_SECRET'), '目录穿越读到了静态根之外的文件！');
    if (traversal.status !== 404) {
      assert.ok(traversal.text.includes('INDEX_MARKER'), `越界路径应 404 或回退 index.html，实际 ${traversal.status}`);
    }
    const encodedTraversal = await api(srv.base, '/%2e%2e/%2e%2e/%2e%2e/etc/passwd');
    assert.ok(!encodedTraversal.text.includes('root:'), '目录穿越读到了系统文件！');

    // HEAD 可用
    const head = await fetch(`${srv.base}/`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');

    // 静态路径不接受写方法
    const post = await api(srv.base, '/style.css', { method: 'POST', body: {} });
    assert.equal(post.status, 405);
  } finally {
    await srv.stop();
  }
});

test('seed.mjs：通过公开 API 造 40 条演示数据，且不泄漏到点亮前 state', async () => {
  const srv = await startServer();
  try {
    const run = await runSeed(['--base', srv.base, '--count', '40', '--quiet']);
    assert.equal(run.code, 0, `seed 退出码 ${run.code}\nstdout:\n${run.stdout}\nstderr:\n${run.stderr}`);

    const health = await api(srv.base, '/api/health');
    assert.equal(health.json.total, 40, 'seed --count 40 应写入 40 条');
    const state = await api(srv.base, '/api/state');
    assert.equal(state.json.total, 40);
    assert.equal(state.json.wishes, null, '点亮前不返回 wishes');
    for (const item of state.json.ornaments) assertBareOrnament(item, 'seed 后裸挂饰');

    const disk = JSON.parse(await readFile(join(srv.dataDir, 'wishes.json'), 'utf8'));
    assert.equal(disk.ornaments.length, 40);
    const slots = disk.ornaments.map((item) => item.slot);
    assert.equal(new Set(slots).size, 40, 'slot 必须唯一');
    assert.deepEqual(slots, [...slots].sort((x, y) => x - y), 'slot 必须递增');
    const perCid = new Map();
    for (const item of disk.ornaments) {
      perCid.set(item.cid, (perCid.get(item.cid) || 0) + 1);
      assert.ok(['ball', 'star', 'bell', 'candy', 'snowflake'].includes(item.shape), `非法 shape ${item.shape}`);
      assert.ok(['gold', 'ice', 'pearl', 'rose', 'pine', 'crimson'].includes(item.color), `非法 color ${item.color}`);
      assert.ok(codePointLength(item.wish) >= 1 && codePointLength(item.wish) <= 60, `愿望长度越界：${item.wish}`);
      assert.ok(codePointLength(item.name) <= 12, `署名长度越界：${item.name}`);
      assert.ok(item.at > 0, 'at 应为服务器时间');
    }
    for (const [cid, count] of perCid) assert.ok(count <= 1, `cid ${cid} 挂了 ${count} 条祝福（每人上限 1）`);

    // --dry-run 不写入
    const dry = await runSeed(['--base', srv.base, '--count', '5', '--quiet', '--dry-run']);
    assert.equal(dry.code, 0, dry.stderr);
    assert.equal((await api(srv.base, '/api/health')).json.total, 40, 'dry-run 不应写入数据');

    // 服务没起时给出可读错误
    const offline = await runSeed(['--base', 'http://127.0.0.1:1', '--count', '1'], 30000);
    assert.equal(offline.code, 2, `连不上时 seed 应以 2 退出，实际 ${offline.code}\n${offline.stderr}`);
    assert.ok(offline.stderr.includes('连不上'), offline.stderr);
  } finally {
    await srv.stop();
  }
});

test('Upstash 模式：读写、重启不丢、跨实例并发不丢数据', async () => {
  const mock = await startMockUpstash();
  let srv = null;
  let srv2 = null;
  try {
    srv = await startServer({ UPSTASH_REDIS_REST_URL: mock.url, UPSTASH_REDIS_REST_TOKEN: mock.token });
    const a = await session(srv.base);
    const b = await session(srv.base);
    assert.equal((await createWish(srv.base, a.token, 'Redis 里的第一个祝福', { name: '小粉' })).status, 201);
    assert.equal((await createWish(srv.base, b.token, 'Redis 里的第二个祝福')).status, 201);
    const state = await api(srv.base, '/api/state', { token: a.token });
    assert.equal(state.json.total, 2);
    assert.equal(state.json.mine.length, 1);

    const stored = JSON.parse(mock.raw('tree:state:v1'));
    assert.equal(stored.ornaments.length, 2, '愿望应写进 Upstash');
    assert.equal(typeof stored.ornaments[0].cid, 'string', '内部快照保留 cid 用于归属判断');

    // 两个实例共用同一个 Redis：并发写 6 条，CAS 必须保证一条都不丢
    srv2 = await startServer({ UPSTASH_REDIS_REST_URL: mock.url, UPSTASH_REDIS_REST_TOKEN: mock.token });
    const users = [];
    for (let index = 0; index < 6; index += 1) users.push(await session(srv.base));
    const targets = [srv, srv2, srv, srv2, srv, srv2];
    const results = await Promise.all(users.map((user, index) => createWish(targets[index].base, user.token, `跨实例并发 ${index}`)));
    for (const result of results) assert.equal(result.status, 201, result.text);

    const persisted = JSON.parse(mock.raw('tree:state:v1'));
    assert.equal(persisted.ornaments.length, 8, '跨实例并发写不能丢数据');
    const slots = persisted.ornaments.map((item) => item.slot);
    assert.equal(new Set(slots).size, 8, 'slot 不能重复');

    // 读请求最多 1 秒回源一次：两个实例都应最终看到 8
    const totalA = await waitFor(async () => {
      const res = await api(srv.base, '/api/state');
      return res.json.total === 8 ? 8 : null;
    });
    const totalB = await waitFor(async () => {
      const res = await api(srv2.base, '/api/state');
      return res.json.total === 8 ? 8 : null;
    });
    assert.equal(totalA, 8, '实例 A 应同步到 8 条');
    assert.equal(totalB, 8, '实例 B 应同步到 8 条');

    // 模拟免费 PaaS 重启（换容器）：Redis 里的数据 + 无状态 token 都应继续有效
    const token = a.token;
    await srv.stop();
    srv = null;
    await srv2.stop();
    srv2 = null;
    const restarted = await startServer({ UPSTASH_REDIS_REST_URL: mock.url, UPSTASH_REDIS_REST_TOKEN: mock.token });
    srv = restarted;
    const afterRestart = await api(restarted.base, '/api/state', { token });
    assert.equal(afterRestart.json.total, 8, '重启后数据应仍在');
    assert.equal(afterRestart.json.mine.length, 1, '重启后同一 token 仍能认出本人');
    const patched = await api(restarted.base, `/api/wish/${afterRestart.json.mine[0].id}`, { method: 'PATCH', body: { wish: '重启后改的' }, token });
    assert.equal(patched.status, 200, patched.text);
    assert.equal(JSON.parse(mock.raw('tree:state:v1')).ornaments.find((item) => item.id === afterRestart.json.mine[0].id).wish, '重启后改的');
  } finally {
    if (srv) await srv.stop();
    if (srv2) await srv2.stop();
    await mock.stop();
  }
});

test('Upstash CAS：两个客户端同时改同一 key 只有一个成功，重读后可写', async () => {
  const mock = await startMockUpstash();
  try {
    const backendA = new UpstashBackend({ url: mock.url, token: mock.token, key: 'cas:test' });
    const backendB = new UpstashBackend({ url: mock.url, token: mock.token, key: 'cas:test' });
    const initial = await backendA.load();
    assert.equal(initial.version, null);
    assert.equal(await backendA.save(JSON.stringify({ n: 1 }), initial.version), true);

    const versionB = (await backendB.load()).version;
    const versionA = (await backendA.load()).version;
    assert.equal(versionB, versionA, '两个客户端读到的版本应一致');
    assert.equal(await backendA.save(JSON.stringify({ n: 2 }), versionA), true);
    assert.equal(await backendB.save(JSON.stringify({ n: 3 }), versionB), false, '过期版本写入必须失败');

    const fresh = await backendB.load();
    assert.equal(fresh.data.n, 2, 'CAS 失败后应能读到新值');
    assert.equal(await backendB.save(JSON.stringify({ n: 3 }), fresh.version), true);
    assert.equal(JSON.parse(mock.raw('cas:test')).n, 3);
  } finally {
    await mock.stop();
  }
});

test('Upstash 容错：坏 JSON 可启动并用空数据恢复写入；只配 URL 不配 token 应启动失败', async () => {
  const mock = await startMockUpstash();
  try {
    mock.setRaw('tree:state:v1', '{ 这不是合法 JSON');
    const srv = await startServer({ UPSTASH_REDIS_REST_URL: mock.url, UPSTASH_REDIS_REST_TOKEN: mock.token });
    try {
      assert.equal((await api(srv.base, '/api/health')).json.total, 0, '坏数据应以空状态启动');
      const u = await session(srv.base);
      assert.equal((await createWish(srv.base, u.token, '损坏之后还能写')).status, 201);
      const stored = JSON.parse(mock.raw('tree:state:v1'));
      assert.equal(stored.ornaments.length, 1, '恢复写入后应是合法 JSON');
    } finally {
      await srv.stop();
    }
  } finally {
    await mock.stop();
  }

  const bad = await startServerExpectFailure({ UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:1' });
  assert.equal(bad.code, 1, `只配 URL 应以 1 退出，实际 ${bad.code}`);
  assert.ok(bad.stderr.includes('UPSTASH'), `stderr 应提示 UPSTASH：${bad.stderr}`);
});

test('API 契约：site.title / site.hostName 默认值稳定且永不为 null', async () => {
  const srv = await startServer();
  try {
    const state = await api(srv.base, '/api/state');
    assert.deepEqual(Object.keys(state.json.site).sort(), ['hostName', 'lightAt', 'startAt', 'title']);
    assert.equal(state.json.site.title, '平安夜 · 祝福树');
    assert.equal(state.json.site.hostName, '');
    assert.equal(typeof state.json.site.title, 'string');
    assert.equal(typeof state.json.site.hostName, 'string');
    assert.notEqual(state.json.site.title, null);
    assert.notEqual(state.json.site.hostName, null);
    assert.equal(typeof state.json.site.startAt, 'number');
    assert.equal(typeof state.json.site.lightAt, 'number');
  } finally {
    await srv.stop();
  }

  // 空/空白环境变量回落到默认，而不是 null
  const blank = await startServer({ SITE_TITLE: '   ', HOST_NAME: '   ' });
  try {
    const state = await api(blank.base, '/api/state');
    assert.equal(state.json.site.title, '平安夜 · 祝福树');
    assert.equal(state.json.site.hostName, '');
  } finally {
    await blank.stop();
  }

  // 自定义值原样下发（含重启后）
  const custom = await startServer({ SITE_TITLE: '我们的愿望树', HOST_NAME: '小粉' });
  try {
    const state = await api(custom.base, '/api/state');
    assert.equal(state.json.site.title, '我们的愿望树');
    assert.equal(state.json.site.hostName, '小粉');
  } finally {
    await custom.stop();
  }
});

test('站点署名：管理页设置名字→state 即时生效→重启仍在→可清除→校验/鉴权/表单', async () => {
  const adminKey = 'site-key';
  const srv = await startServer({ ADMIN_KEY: adminKey });
  let restarted = null;
  const siteUrl = `/api/admin/site?key=${encodeURIComponent(adminKey)}`;
  try {
    // 默认：名字为空串、标题是默认标题
    const before = await api(srv.base, '/api/state');
    assert.equal(before.json.site.hostName, '');
    assert.equal(before.json.site.title, '平安夜 · 祝福树');

    // JSON 设置名字（自动 trim），标题变「名字的圣诞树」
    const set = await api(srv.base, siteUrl, { method: 'POST', body: { hostName: '  小粉  ' } });
    assert.equal(set.status, 200, set.text);
    assert.equal(set.json.ok, true);
    assert.equal(set.json.now > 0, true);
    assert.equal(set.json.site.hostName, '小粉');
    assert.equal(set.json.site.title, '小粉的圣诞树');
    const after = await api(srv.base, '/api/state');
    assert.equal(after.json.site.hostName, '小粉', 'state 应立即生效');
    assert.equal(after.json.site.title, '小粉的圣诞树');

    // 长度：12 字通过，13 字拒绝；类型 / 控制字符 / 空 patch 拒绝
    const twelveName = '一二三四五六七八九十十一';
    const twelve = await api(srv.base, siteUrl, { method: 'POST', body: { hostName: twelveName } });
    assert.equal(twelve.status, 200, twelve.text);
    assert.equal(twelve.json.site.hostName, twelveName);
    assert.equal(codePointLength(twelveName), 12);
    expectError(await api(srv.base, siteUrl, { method: 'POST', body: { hostName: '一二三四五六七八九十十一十二' } }), 400, 'BAD_INPUT', '13 字名字');
    expectError(await api(srv.base, siteUrl, { method: 'POST', body: { hostName: 42 } }), 400, 'BAD_INPUT', '名字不是字符串');
    expectError(await api(srv.base, siteUrl, { method: 'POST', body: { hostName: '带\u0000控制字符' } }), 400, 'BAD_INPUT', '名字含控制字符');
    expectError(await api(srv.base, siteUrl, { method: 'POST', body: {} }), 400, 'BAD_INPUT', '没有任何字段');

    // 可选 siteTitle：优先级高于「名字的圣诞树」；清空后回到推导标题
    const withTitle = await api(srv.base, siteUrl, { method: 'POST', body: { siteTitle: '我们的愿望树' } });
    assert.equal(withTitle.status, 200, withTitle.text);
    assert.equal(withTitle.json.site.title, '我们的愿望树');
    assert.equal(withTitle.json.site.hostName, twelveName, '只改标题不应动名字');
    const clearTitle = await api(srv.base, siteUrl, { method: 'POST', body: { siteTitle: '' } });
    assert.equal(clearTitle.json.site.title, `${twelveName}的圣诞树`);
    expectError(await api(srv.base, siteUrl, { method: 'POST', body: { siteTitle: '字'.repeat(31) } }), 400, 'BAD_INPUT', '31 字标题');

    // 鉴权：无 key / 错 key 401；GET 方法 404；未配置 ADMIN_KEY 的环境见另一条用例
    expectError(await api(srv.base, '/api/admin/site', { method: 'POST', body: { hostName: 'x' } }), 401, 'UNAUTHORIZED', '无 key 设置');
    expectError(await api(srv.base, '/api/admin/site?key=wrong', { method: 'POST', body: { hostName: 'x' } }), 401, 'UNAUTHORIZED', '错 key 设置');
    expectError(await api(srv.base, siteUrl), 404, 'NOT_FOUND', 'GET 设置接口');

    // 清除名字：hostName 变空串，标题回默认；再设置一次用于重启验证
    const cleared = await api(srv.base, siteUrl, { method: 'POST', body: { hostName: '' } });
    assert.equal(cleared.json.site.hostName, '');
    assert.equal(cleared.json.site.title, '平安夜 · 祝福树');
    const again = await api(srv.base, siteUrl, { method: 'POST', body: { hostName: '小松·<&>' } });
    assert.equal(again.status, 200, again.text);

    // admin 页面：有表单、无内联 JS，当前名字/标题已转义
    const page = await api(srv.base, `/admin?key=${encodeURIComponent(adminKey)}`);
    assert.equal(page.status, 200);
    assert.ok(page.text.includes('这棵树是谁的'), '管理页应有名字表单');
    assert.ok(page.text.includes('还没有祝福'), '空态文案应为「还没有祝福」');
    assert.ok(!page.text.includes('还没有愿望'), '空态不应再出现「愿望」');
    assert.match(page.text, /<form method="post" action="\/api\/admin\/site\?key=site-key"/);
    assert.ok(!page.text.includes('<script'), '管理页不允许内联脚本');
    assert.ok(!page.text.includes('小松·<&>'), '页面里的用户文字必须转义');
    assert.ok(page.text.includes('小松·&lt;&amp;&gt;'), '名字应按 HTML 实体转义');
    assert.ok(page.text.includes('小松·&lt;&amp;&gt;的圣诞树'), '标题也应转义展示');

    // HTML 表单 POST → 303 回 /admin?saved=1，页面提示已保存，CSP 不变
    const formRes = await api(srv.base, siteUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      raw: `hostName=${encodeURIComponent('雪球')}`,
    });
    assert.equal(formRes.status, 200, '表单提交应 303 后跟到管理页');
    assert.equal(formRes.redirected, true, '表单提交应发生 303 重定向');
    assert.match(formRes.url, /\/admin\?key=site-key&saved=1$/, '重定向目标应是 /admin?key=…&saved=1');
    assert.ok(formRes.text.includes('✓ 已保存'), '保存成功后页面要有提示');
    assert.ok(formRes.text.includes('value="雪球"'), '表单里应回显当前名字');
    assert.equal(
      formRes.headers.get('content-security-policy'),
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
      'CSP 应保持不变',
    );

    // 重启后仍在
    await srv.stop();
    restarted = await startServer({ DATA_DIR: srv.dataDir, ADMIN_KEY: adminKey });
    const persisted = await api(restarted.base, '/api/state');
    assert.equal(persisted.json.site.hostName, '雪球', '重启后名字应仍在');
    assert.equal(persisted.json.site.title, '雪球的圣诞树');

    // 清空后重启仍为空
    const clear2 = await api(restarted.base, `/api/admin/site?key=${encodeURIComponent(adminKey)}`, { method: 'POST', body: { hostName: '' } });
    assert.equal(clear2.json.site.hostName, '');
    await restarted.stop();
    restarted = await startServer({ DATA_DIR: srv.dataDir, ADMIN_KEY: adminKey });
    const blank = await api(restarted.base, '/api/state');
    assert.equal(blank.json.site.hostName, '');
    assert.equal(blank.json.site.title, '平安夜 · 祝福树');
  } finally {
    await srv.stop();
    if (restarted) await restarted.stop();
  }
});

test('站点署名：环境变量默认被管理页覆盖，清空后回落环境变量标题', async () => {
  const srv = await startServer({ ADMIN_KEY: 'env-key', SITE_TITLE: '冬日愿望树', HOST_NAME: '部署署名' });
  try {
    const state = await api(srv.base, '/api/state');
    assert.equal(state.json.site.title, '冬日愿望树');
    assert.equal(state.json.site.hostName, '部署署名');

    const set = await api(srv.base, '/api/admin/site?key=env-key', { method: 'POST', body: { hostName: '阿树' } });
    assert.equal(set.json.site.hostName, '阿树');
    assert.equal(set.json.site.title, '阿树的圣诞树', '管理页设置覆盖环境变量标题');

    const clear = await api(srv.base, '/api/admin/site?key=env-key', { method: 'POST', body: { hostName: '' } });
    assert.equal(clear.json.site.hostName, '', '显式清空后不再显示环境变量名字');
    assert.equal(clear.json.site.title, '冬日愿望树', '标题回落到 SITE_TITLE');
  } finally {
    await srv.stop();
  }
});

test('站点署名在 Upstash 模式下同样持久化', async () => {
  const mock = await startMockUpstash();
  let srv = null;
  try {
    const env = {
      UPSTASH_REDIS_REST_URL: mock.url,
      UPSTASH_REDIS_REST_TOKEN: mock.token,
      ADMIN_KEY: 'up-key',
    };
    srv = await startServer(env);
    const set = await api(srv.base, '/api/admin/site?key=up-key', { method: 'POST', body: { hostName: '阿树' } });
    assert.equal(set.status, 200, set.text);
    const stored = JSON.parse(mock.raw('tree:state:v1'));
    assert.equal(stored.site.hostName, '阿树', '名字应写进 Upstash 快照');
    await srv.stop();
    srv = null;

    srv = await startServer(env);
    const state = await api(srv.base, '/api/state');
    assert.equal(state.json.site.hostName, '阿树', 'Upstash 重启后名字应仍在');
    assert.equal(state.json.site.title, '阿树的圣诞树');
  } finally {
    if (srv) await srv.stop();
    await mock.stop();
  }
});

/** 跑 scripts/seed.mjs（输出落文件，避免匿名管道） */
async function runSeed(args, timeoutMs = 120000) {
  const logDir = join(TMP_ROOT, 'seed-logs');
  await mkdir(logDir, { recursive: true });
  seedRunSeq += 1;
  const stamp = `${Date.now()}-${seedRunSeq}`;
  const outFile = join(logDir, `${stamp}.out.log`);
  const errFile = join(logDir, `${stamp}.err.log`);
  const outFd = openSync(outFile, 'w');
  const errFd = openSync(errFile, 'w');
  const child = spawn(process.execPath, [join(ROOT, 'scripts', 'seed.mjs'), ...args], {
    cwd: ROOT,
    env: cleanEnv(),
    stdio: ['ignore', outFd, errFd],
  });
  closeSync(outFd);
  closeSync(errFd);
  const code = await new Promise((resolveRun) => {
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.once('exit', (exitCode) => {
      clearTimeout(timer);
      resolveRun(exitCode);
    });
  });
  return { code, stdout: readFileSafe(outFile), stderr: readFileSafe(errFile) };
}

// ---------------------------------------------------------------------------

/** 轮询直到 fn 返回真值（异步条件断言用） */
async function waitFor(fn, timeoutMs = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolveWait) => setTimeout(resolveWait, 150));
  }
  return null;
}

/**
 * 最小 Upstash Redis REST 模拟（仅自测用）：支持 GET / SET [NX] / DEL / EVAL(CAS)。
 * 协议与真实 Upstash 一致：POST 根路径 + JSON 数组命令，返回 { result }。
 */
async function startMockUpstash() {
  /** @type {Map<string, string>} */
  const map = new Map();
  const stats = { commands: 0 };
  const server = http.createServer((req, res) => {
    const auth = String(req.headers.authorization || '');
    if (!auth.startsWith('Bearer mock-token')) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      const reply = (result) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ result }));
      };
      let command;
      try {
        command = JSON.parse(body);
      } catch {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'bad json' }));
        return;
      }
      stats.commands += 1;
      const [name, ...args] = command;
      if (name === 'GET') {
        reply(map.has(args[0]) ? map.get(args[0]) : null);
        return;
      }
      if (name === 'SET') {
        const [key, value, option] = args;
        if (option === 'NX' && map.has(key)) {
          reply(null);
          return;
        }
        map.set(key, value);
        reply('OK');
        return;
      }
      if (name === 'DEL') {
        reply(map.delete(args[0]) ? 1 : 0);
        return;
      }
      if (name === 'EVAL') {
        // 我们的脚本格式：EVAL <script> 1 <key> <expected> <next>
        const key = args[2];
        const expected = args[3];
        const next = args[4];
        const current = map.has(key) ? map.get(key) : null;
        if (current === expected) {
          map.set(key, next);
          reply(1);
        } else {
          reply(0);
        }
        return;
      }
      reply(null);
    });
  });
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : 0;
  const handle = {
    url: `http://127.0.0.1:${port}`,
    token: 'mock-token',
    stats,
    raw(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setRaw(key, value) {
      map.set(key, value);
    },
    async stop() {
      mockServers.delete(handle);
      await new Promise((resolveClose) => server.close(resolveClose));
    },
  };
  mockServers.add(handle);
  return handle;
}

after(async () => {
  for (const mock of mockServers) {
    try {
      await mock.stop();
    } catch {
      /* ignore */
    }
  }
  for (const handle of running) {
    try {
      handle.child.kill('SIGKILL');
    } catch {
      /* ignore */
    }
  }
  await rm(TMP_ROOT, { recursive: true, force: true }).catch(() => {});
});
