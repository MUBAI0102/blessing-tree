#!/usr/bin/env node
// 多树后端自测（docs/MULTI-TREE.md 的自动化断言）
// 运行：node scripts/selftest.mjs
// 覆盖：会话/token、种树（每人 1 棵/校验/TREE_EXISTS）、每树每人 1 条、两树隔离、
//       点亮前不泄露他人 wish/name/cid、点亮后全量、改名/删改祝福、witness、
//       TREE_FULL、旧 v1 数据迁移 legacy、管理页/管理 API、限流、重启持久化、
//       损坏容错、Upstash Redis 存储（含跨实例并发）、seed 多树、静态 SPA 回退。
// 实现说明：子进程用「文件重定向」而非 pipe 收集输出，端口由父进程探好后传给子进程。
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

function freshIp() {
  ipSeq += 1;
  return `10.8.${Math.floor(ipSeq / 250)}.${(ipSeq % 250) + 1}`;
}

function cleanEnv() {
  const env = { ...process.env };
  for (const key of [
    'PORT', 'BIND_HOST', 'DATA_FILE', 'DATA_DIR', 'PUBLIC_DIR', 'START_AT', 'LIGHT_AT',
    'NOW_OVERRIDE', 'SITE_TITLE', 'HOST_NAME', 'SECRET', 'ADMIN_KEY', 'ALLOW_AFTER_LIGHT',
    'RATE_LIMIT_PER_HOUR', 'MAX_SLOTS', 'MAX_TREES_PER_IP_HOUR', 'MAX_WISHES_PER_CID',
    'BACKUP_DAILY', 'BACKUP_KEEP_DAYS', 'TRUST_PROXY', 'NODE_ENV',
    'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'UPSTASH_STATE_KEY',
  ]) {
    delete env[key];
  }
  return env;
}

/** 探一个空闲端口交给子进程 */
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
      /* 还没起来 */
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 60));
  }
  return false;
}

/**
 * 启动测试服务器。
 * @param {Record<string,string>} [overrides]
 */
async function startServer(overrides = {}) {
  serverSeq += 1;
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
    const timer = setTimeout(() => child.kill('SIGKILL'), 8000);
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
 * @param {{method?:string, body?:unknown, token?:string, ip?:string|null|undefined, raw?:string, headers?:Record<string,string>, redirect?:string}} [options]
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

function createTree(base, token, hostName, ip) {
  return api(base, '/api/tree', { method: 'POST', body: { hostName }, token, ip });
}

function getTree(base, treeId, options = {}) {
  return api(base, `/api/tree/${treeId}`, options);
}

function addWish(base, treeId, token, wish, extras = {}, ip) {
  return api(base, `/api/tree/${treeId}/wish`, {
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
const TREE_KEYS = ['background', 'createdAt', 'hostName', 'id', 'isOwner', 'title', 'total', 'witnessed'];

function assertBareOrnament(item, label) {
  assert.deepEqual(Object.keys(item).sort(), BARE_KEYS, `${label}：裸挂饰只允许 id/slot/shape/color/at，实际 ${JSON.stringify(Object.keys(item))}`);
}

function assertFullOrnament(item, label) {
  assert.deepEqual(Object.keys(item).sort(), FULL_KEYS, `${label}：完整挂饰字段不符，实际 ${JSON.stringify(Object.keys(item))}`);
}

function assertTreeSummary(tree, label) {
  assert.deepEqual(Object.keys(tree).sort(), TREE_KEYS, `${label}：树摘要字段不符，实际 ${JSON.stringify(Object.keys(tree))}`);
}

function codePointLength(text) {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

/** 造合法 cid（32 位） */
function cidFor(n) {
  return 'fixturecid' + String(n).padStart(22, '0');
}

/** 造一条祝福记录 */
function wishRecord({ slot, cid, wish = '夹具祝福', name = '', id }) {
  return {
    id: id || `o_${(slot + 1).toString(16).padStart(6, '0')}`,
    slot,
    shape: SHAPES[slot % SHAPES.length],
    color: COLORS[slot % COLORS.length],
    wish,
    name,
    cid,
    at: Date.parse('2026-12-05T10:00:00+08:00'),
  };
}

/** 造 v2 数据文件内容 */
function v2Fixture(trees) {
  return { version: 2, trees };
}

function makeTreeFixture({ id, hostName = '小粉', background, creatorCid = '', wishes = [], witnessCids = [], createdAt = Date.parse('2026-12-05T10:00:00+08:00') }) {
  return {
    id,
    hostName,
    title: hostName ? `${hostName}的圣诞树` : '我的圣诞树',
    ...(background ? { background } : {}),
    createdAt,
    creatorCid,
    witnessCids,
    nextSlot: wishes.length,
    wishes,
  };
}

/** 造 v1 单树数据文件内容 */
function legacyFixture({ siteHostName = '', wishes = [], witnesses = [] }) {
  return {
    version: 1,
    nextSlot: wishes.length,
    ornaments: wishes,
    witnesses,
    site: { hostName: siteHostName },
  };
}

// ---------------------------------------------------------------------------

test('会话与身份：cid/token、GET /api/my 鉴权', async () => {
  const srv = await startServer();
  try {
    const anonymous = await api(srv.base, '/api/session', { method: 'POST' });
    assert.equal(anonymous.status, 200);
    assert.match(anonymous.json.cid, /^[0-9a-f]{32}$/);
    assert.equal(typeof anonymous.json.now, 'number');

    const localCid = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const bound = await session(srv.base, localCid);
    assert.equal(bound.cid, localCid);

    const mine = await api(srv.base, '/api/my', { token: bound.token });
    assert.equal(mine.status, 200);
    assert.equal(mine.json.tree, null, '没种过树时 /api/my 的 tree 应为 null');

    expectError(await api(srv.base, '/api/my'), 401, 'UNAUTHORIZED', '无 token 查我的树');
    expectError(await api(srv.base, '/api/my', { token: 'forged.token' }), 401, 'UNAUTHORIZED', '伪造 token 查我的树');
    expectError(await createTree(srv.base, null, '小粉'), 401, 'UNAUTHORIZED', '无 token 种树');
  } finally {
    await srv.stop();
  }
});

test('种树：校验、返回结构、每人只能 1 棵、GET /api/my', async () => {
  const srv = await startServer();
  const owner = await session(srv.base);
  try {
    const created = await createTree(srv.base, owner.token, '  小粉  ');
    assert.equal(created.status, 201, created.text);
    assert.equal(created.json.ok, true);
    assert.equal(typeof created.json.now, 'number');
    assertTreeSummary(created.json.tree, '种树回包');
    assert.equal(created.json.tree.hostName, '小粉', 'hostName 应 trim');
    assert.equal(created.json.tree.title, '小粉的圣诞树');
    assert.equal(created.json.tree.isOwner, true);
    assert.equal(created.json.tree.total, 0);
    assert.equal(created.json.tree.witnessed, 0);
    assert.match(created.json.tree.id, /^[a-z0-9]{8}$/, 'treeId 应是 8 位 base36 小写');
    assert.equal(created.json.sharePath, `/t/${created.json.tree.id}`);
    const treeId = created.json.tree.id;

    const mine = await api(srv.base, '/api/my', { token: owner.token });
    assert.equal(mine.status, 200);
    assert.equal(mine.json.tree.id, treeId);
    assert.equal(mine.json.tree.isOwner, true);

    // 同一个 cid 再种 → 409 TREE_EXISTS，带已有树与 sharePath
    const again = await createTree(srv.base, owner.token, '第二棵');
    expectError(again, 409, 'TREE_EXISTS', '同一 cid 种第 2 棵');
    assert.equal(again.json.error.tree.id, treeId, 'TREE_EXISTS 应带回已有树');
    assert.equal(again.json.error.sharePath, `/t/${treeId}`);

    // 名字校验
    const other = await session(srv.base);
    expectError(await createTree(srv.base, other.token, ''), 400, 'BAD_INPUT', '空名字');
    expectError(await createTree(srv.base, other.token, '   '), 400, 'BAD_INPUT', '空白名字');
    expectError(await createTree(srv.base, other.token, '一二三四五六七八九十十一十二'), 400, 'BAD_INPUT', '13 字名字');
    expectError(await createTree(srv.base, other.token, '带\u0000控制字符'), 400, 'BAD_INPUT', '控制字符名字');
    expectError(await createTree(srv.base, other.token, 42), 400, 'BAD_INPUT', '名字不是字符串');
    expectError(await api(srv.base, '/api/tree', { method: 'POST', body: {} , token: other.token }), 400, 'BAD_INPUT', '缺少名字');
    expectError(await api(srv.base, '/api/tree', { method: 'GET' }), 404, 'NOT_FOUND', 'GET /api/tree 不存在');
  } finally {
    await srv.stop();
  }
});

test('每棵树背景：默认 galaxy、四种都能建、非法 400、旧数据补 galaxy、两树互不影响', async () => {
  const BACKGROUNDS = ['galaxy', 'fireplace', 'forest', 'lake'];
  const srv = await startServer({ ADMIN_KEY: 'bg-key' });
  try {
    // 缺省 → galaxy
    const a = await session(srv.base);
    const def = await createTree(srv.base, a.token, '默认背景树');
    assert.equal(def.status, 201, def.text);
    assert.equal(def.json.tree.background, 'galaxy', '缺省背景应为 galaxy');
    assertTreeSummary(def.json.tree, '种树回包（背景）');
    assert.equal((await getTree(srv.base, def.json.tree.id)).json.tree.background, 'galaxy');
    assert.equal((await api(srv.base, '/api/my', { token: a.token })).json.tree.background, 'galaxy');

    // 四种背景都能建，GET 树页 / GET /api/my / 写祝福回包的 tree 都带 background
    const created = {};
    for (const background of BACKGROUNDS) {
      const owner = await session(srv.base);
      const res = await api(srv.base, '/api/tree', {
        method: 'POST',
        body: { hostName: `${background}树`, background },
        token: owner.token,
      });
      assert.equal(res.status, 201, res.text);
      assert.equal(res.json.tree.background, background, `${background} 应写入`);
      const page = await getTree(srv.base, res.json.tree.id);
      assert.equal(page.json.tree.background, background);
      const my = await api(srv.base, '/api/my', { token: owner.token });
      assert.equal(my.json.tree.background, background);
      created[background] = res.json.tree.id;
    }

    // 两棵树不同背景互不影响
    assert.equal((await getTree(srv.base, created.fireplace)).json.tree.background, 'fireplace');
    assert.equal((await getTree(srv.base, created.lake)).json.tree.background, 'lake');
    assert.equal((await api(srv.base, `/api/my`, { token: (await session(srv.base)).token })).json.tree, null);

    // 写祝福回包里的 tree 也带 background
    const visitor = await session(srv.base);
    const wishRes = await addWish(srv.base, created.forest, visitor.token, '在森林背景的树上写祝福');
    assert.equal(wishRes.status, 201, wishRes.text);
    assert.equal(wishRes.json.tree.background, 'forest');

    // 非法背景 → 400 BAD_INPUT
    for (const bad of ['sunset', 'Galaxy', '银河', 42, ['galaxy']]) {
      const owner = await session(srv.base);
      const res = await api(srv.base, '/api/tree', {
        method: 'POST',
        body: { hostName: '非法背景树', background: bad },
        token: owner.token,
      });
      expectError(res, 400, 'BAD_INPUT', `非法背景 ${JSON.stringify(bad)}`);
    }

    // null / 空串按缺省 galaxy 容错
    for (const fallback of [null, '']) {
      const owner = await session(srv.base);
      const res = await api(srv.base, '/api/tree', {
        method: 'POST',
        body: { hostName: '空背景树', background: fallback },
        token: owner.token,
      });
      assert.equal(res.status, 201, res.text);
      assert.equal(res.json.tree.background, 'galaxy');
    }

    // 管理页展示背景中文名
    const adminPage = await api(srv.base, '/admin?key=bg-key');
    assert.equal(adminPage.status, 200);
    for (const label of ['银河', '壁炉', '森林', '湖边']) {
      assert.ok(adminPage.text.includes(label), `管理页应显示背景「${label}」`);
    }
  } finally {
    await srv.stop();
  }

  // 旧数据没有 background：v2 文件与 v1 迁移都应补 galaxy
  serverSeq += 1;
  const dir = join(TMP_ROOT, `bg-old-${serverSeq}`);
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'wishes.json');
  const oldCid = cidFor(4242);
  const legacyCid = cidFor(4343);
  await writeFile(file, JSON.stringify(v2Fixture({
    oldtree: {
      id: 'oldtree',
      hostName: '旧树',
      title: '旧树的圣诞树',
      createdAt: Date.parse('2026-12-05T10:00:00+08:00'),
      creatorCid: oldCid,
      witnessCids: [],
      wishes: [
        wishRecord({ slot: 0, cid: legacyCid, wish: '旧数据祝福' }),
      ],
    },
  })), 'utf8');
  const old = await startServer({ DATA_FILE: file });
  try {
    const page = await getTree(old.base, 'oldtree');
    assert.equal(page.json.tree.background, 'galaxy', '旧 v2 数据缺 background 应补 galaxy');
    assert.equal((await getTree(old.base, 'oldtree')).json.ornaments.length, 1, '旧祝福不能丢');
    const owner = await session(old.base, oldCid);
    assert.equal((await api(old.base, '/api/my', { token: owner.token })).json.tree.background, 'galaxy');
  } finally {
    await old.stop();
  }

  // v1 单树数据迁移后同样补 galaxy
  serverSeq += 1;
  const dir1 = join(TMP_ROOT, `bg-v1-${serverSeq}`);
  await mkdir(dir1, { recursive: true });
  const v1File = join(dir1, 'wishes.json');
  await writeFile(v1File, JSON.stringify(legacyFixture({
    siteHostName: '小粉',
    wishes: [wishRecord({ slot: 0, cid: cidFor(55), wish: 'v1 旧祝福' })],
  })), 'utf8');
  const migrated = await startServer({ DATA_FILE: v1File });
  try {
    const page = await getTree(migrated.base, 'legacy');
    assert.equal(page.json.tree.background, 'galaxy', 'v1 迁移树应补 galaxy');
  } finally {
    await migrated.stop();
  }
});

test('树主删树：非树主 404、成功删旧链接 404、/api/my 清空、同 cid 可重新种、点亮后 LOCKED', async () => {
  const srv = await startServer({ RATE_LIMIT_PER_HOUR: '1000' });
  const owner = await session(srv.base);
  const other = await session(srv.base);
  const visitor = await session(srv.base);
  let treeId = null;
  try {
    const tree = (await createTree(srv.base, owner.token, '小粉')).json.tree;
    treeId = tree.id;
    assert.equal((await addWish(srv.base, treeId, visitor.token, '会被一起删掉的祝福')).status, 201);
    const otherTree = (await createTree(srv.base, other.token, '阿橘')).json.tree;

    // 非树主不能删（404，不泄漏存在性），树必须还在
    expectError(await api(srv.base, `/api/tree/${treeId}`, { method: 'DELETE', token: other.token }), 404, 'NOT_FOUND', '非树主删树');
    assert.equal((await getTree(srv.base, treeId)).status, 200, '被拒绝后树应还在');
    assert.equal((await getTree(srv.base, treeId)).json.tree.total, 1);
    // 未登录 401 / 不存在的树 404
    expectError(await api(srv.base, `/api/tree/${treeId}`, { method: 'DELETE' }), 401, 'UNAUTHORIZED', '未登录删树');
    expectError(await api(srv.base, '/api/tree/nosuch01', { method: 'DELETE', token: owner.token }), 404, 'NOT_FOUND', '删除不存在的树');

    // 树主删除成功
    const deleted = await api(srv.base, `/api/tree/${treeId}`, { method: 'DELETE', token: owner.token });
    assert.equal(deleted.status, 200, deleted.text);
    assert.equal(deleted.json.ok, true);
    assert.equal(deleted.json.removedWishes, 1, '响应应带上一起删掉的祝福数');
    assert.equal(deleted.json.trees, 1);
    assert.equal(deleted.json.wishes, 0);
    assert.equal(typeof deleted.json.now, 'number');

    // 旧链接 404、/api/my 变 null、重复删 404
    expectError(await getTree(srv.base, treeId), 404, 'NOT_FOUND', '删除后旧链接');
    assert.equal((await api(srv.base, '/api/my', { token: owner.token })).json.tree, null, '删除后 /api/my 应为 null');
    expectError(await api(srv.base, `/api/tree/${treeId}`, { method: 'DELETE', token: owner.token }), 404, 'NOT_FOUND', '重复删树');

    // 两棵树隔离：另一棵完全不受影响
    assert.equal((await getTree(srv.base, otherTree.id)).json.tree.id, otherTree.id);
    assert.equal((await api(srv.base, '/api/my', { token: other.token })).json.tree.id, otherTree.id);
    const health = await api(srv.base, '/api/health');
    assert.equal(health.json.trees, 1);
    assert.equal(health.json.wishes, 0);

    // 同一个 cid 可以重新种一棵（新 treeId、空树）
    const recreated = await createTree(srv.base, owner.token, '小粉');
    assert.equal(recreated.status, 201, recreated.text);
    assert.notEqual(recreated.json.tree.id, treeId, '重新种应得到新的 treeId');
    assert.equal(recreated.json.tree.total, 0);
    assert.equal(recreated.json.tree.background, 'galaxy');
    treeId = recreated.json.tree.id;

    await srv.stop();
    // 点亮后删除 → LOCKED
    const lit = await startServer({ DATA_DIR: srv.dataDir, LIGHT_AT: '2026-12-05T20:00:00+08:00' });
    try {
      expectError(await api(lit.base, `/api/tree/${treeId}`, { method: 'DELETE', token: owner.token }), 409, 'LOCKED', '点亮后删树');
      assert.equal((await getTree(lit.base, treeId)).status, 200, '点亮后删树被拒绝时树应还在');
    } finally {
      await lit.stop();
    }
  } finally {
    await srv.stop();
  }
});

test('两树隔离 + 点亮前隐私：ornaments 裸字段、mine 仅本人、绝不泄露他人 wish/name/cid', async () => {
  const nowOverride = '2026-12-10T00:00:00+08:00';
  const srv = await startServer({ NOW_OVERRIDE: nowOverride });
  const A = await session(srv.base);
  const B = await session(srv.base);
  const C = await session(srv.base);
  try {
    const treeA = (await createTree(srv.base, A.token, '甲的树')).json.tree;
    const treeB = (await createTree(srv.base, B.token, '乙的树')).json.tree;
    const secretC = '丙给甲的私密祝福·勿泄漏';
    const nameC = '丙同学';
    const secretA = '甲写给自己的祝福';
    assert.equal((await addWish(srv.base, treeA.id, C.token, secretC, { name: nameC })).status, 201);
    assert.equal((await addWish(srv.base, treeA.id, A.token, secretA, { name: '甲' })).status, 201);

    // 匿名看树 A：只有外形，wishes null，mine 空
    const anon = await getTree(srv.base, treeA.id);
    assert.equal(anon.status, 200);
    assert.equal(anon.json.phase, 'growing');
    assert.equal(anon.json.lightAt, Date.parse('2026-12-24T20:00:00+08:00'));
    assert.equal(anon.json.tree.id, treeA.id);
    assert.equal(anon.json.tree.total, 2);
    assert.equal(anon.json.tree.isOwner, false);
    assert.equal(anon.json.wishes, null, '点亮前 wishes 必须是 null');
    assert.equal(anon.json.mine.length, 0);
    for (const item of anon.json.ornaments) assertBareOrnament(item, '匿名裸挂饰');
    assert.ok(!anon.text.includes(secretC) && !anon.text.includes(secretA), '点亮前泄漏了祝福文字！');
    assert.ok(!anon.text.includes(nameC), '点亮前泄漏了他人 name！');
    assert.ok(!anon.text.includes(C.cid) && !anon.text.includes(A.cid) && !anon.text.includes(B.cid), '响应里出现了 cid！');
    assert.ok(!anon.text.includes('"cid"'), '响应里出现了 cid 字段！');

    // 丙自己看树 A：mine 里能看到自己的文字；看不到甲的文字
    const asC = await getTree(srv.base, treeA.id, { token: C.token });
    assert.equal(asC.json.mine.length, 1);
    assert.equal(asC.json.mine[0].wish, secretC);
    assertFullOrnament(asC.json.mine[0], 'mine');
    assert.ok(!asC.text.includes(secretA), '丙看到了甲的祝福！');

    // 甲看自己的树：mine 只有甲自己的 1 条，看不到丙的文字
    const asA = await getTree(srv.base, treeA.id, { token: A.token });
    assert.equal(asA.json.tree.isOwner, true);
    assert.equal(asA.json.mine.length, 1);
    assert.equal(asA.json.mine[0].wish, secretA);
    assert.ok(!asA.text.includes(secretC), '树主看到了别人的祝福！');

    // 树 B 完全隔离：0 条祝福，不含树 A 的任何文字
    const treeBPage = await getTree(srv.base, treeB.id);
    assert.equal(treeBPage.json.tree.total, 0);
    assert.equal(treeBPage.json.ornaments.length, 0);
    assert.ok(!treeBPage.text.includes(secretC) && !treeBPage.text.includes(secretA), '两棵树串数据了！');

    // growth：createdAt = NOW_OVERRIDE，此时为 0；不存在 → 404
    assert.equal(anon.json.growth, 0);
    assert.equal(anon.json.now, Date.parse(nowOverride));
    expectError(await getTree(srv.base, 'nosuch01'), 404, 'NOT_FOUND', '不存在的树');
  } finally {
    await srv.stop();
  }
});

test('growth 公式：createdAt→LIGHT_AT 的 4 位小数；点亮后为 1', async () => {
  const T0 = '2026-12-10T00:00:00+08:00';
  const startedAt = Date.parse(T0);
  const lightAt = Date.parse('2026-12-24T20:00:00+08:00');
  const T1 = new Date(startedAt + Math.round((lightAt - startedAt) / 4)).toISOString();
  const srv = await startServer({ NOW_OVERRIDE: T0 });
  const owner = await session(srv.base);
  const tree = (await createTree(srv.base, owner.token, '小粉')).json.tree;
  try {
    assert.equal(tree.createdAt, startedAt, '树创建时间应等于服务器 now');
    await srv.stop();
    const quarter = await startServer({ DATA_DIR: srv.dataDir, NOW_OVERRIDE: T1 });
    try {
      const page = await getTree(quarter.base, tree.id);
      assert.equal(page.json.growth, 0.25, 'growth 应为 4 位小数且从 createdAt 起算');
      assert.equal(page.json.now, Date.parse(T1));
    } finally {
      await quarter.stop();
    }
    await srv.stop();
    const lit = await startServer({ DATA_DIR: srv.dataDir, LIGHT_AT: '2026-12-05T20:00:00+08:00' });
    try {
      const page = await getTree(lit.base, tree.id);
      assert.equal(page.json.phase, 'lit');
      assert.equal(page.json.growth, 1);
      assert.deepEqual(page.json.wishes, []);
      assert.equal(page.json.mine.length, 0);
    } finally {
      await lit.stop();
    }
  } finally {
    await srv.stop();
  }
});

test('写祝福：每树每人 1 条、跨树可写、校验、TREE_FULL、slot 不复用', async () => {
  const srv = await startServer({ RATE_LIMIT_PER_HOUR: '1000' });
  const owner = await session(srv.base);
  const visitor = await session(srv.base);
  const other = await session(srv.base);
  try {
    const treeA = (await createTree(srv.base, owner.token, '甲的树')).json.tree;
    const treeB = (await createTree(srv.base, other.token, '乙的树')).json.tree;

    const created = await addWish(srv.base, treeA.id, visitor.token, '祝你今年冬天有热汤喝', {
      name: '丙',
      shape: 'star',
      color: 'ice',
    });
    assert.equal(created.status, 201, created.text);
    assertFullOrnament(created.json.ornament, '写祝福回包');
    assert.equal(created.json.ornament.slot, 0);
    assert.equal(created.json.ornament.wish, '祝你今年冬天有热汤喝');
    assert.equal(created.json.total, 1);
    assert.equal(created.json.mineCount, 1);
    assertTreeSummary(created.json.tree, '写祝福回包 tree');
    assert.equal(created.json.tree.isOwner, false);
    assert.equal(typeof created.json.now, 'number');

    // 同一个 cid 在同一棵树上第 2 条 → LIMIT_REACHED
    const dup = await addWish(srv.base, treeA.id, visitor.token, '再来一条');
    expectError(dup, 409, 'LIMIT_REACHED', '同一棵树第 2 条');
    assert.equal(dup.json.error.message, '每棵树每人只能写 1 个祝福');

    // 同一个 cid 在另一棵树 → 允许
    const onB = await addWish(srv.base, treeB.id, visitor.token, '在乙的树上也写一条');
    assert.equal(onB.status, 201, onB.text);

    // 校验
    const s = await session(srv.base);
    const invalid = [
      [{}, '缺少 wish'],
      [{ wish: '   ' }, '空白 wish'],
      [{ wish: 'x'.repeat(61) }, '61 个字符'],
      [{ wish: 'ok', shape: 'skull' }, '非法 shape'],
      [{ wish: 'ok', color: 'black' }, '非法 color'],
      [{ wish: 'ok', name: 'x'.repeat(13) }, '13 字署名'],
    ];
    for (const [body, label] of invalid) {
      expectError(await api(srv.base, `/api/tree/${treeA.id}/wish`, { method: 'POST', body, token: s.token }), 400, 'BAD_INPUT', label);
    }
    const rawJson = await api(srv.base, `/api/tree/${treeA.id}/wish`, { method: 'POST', raw: '{', token: s.token });
    expectError(rawJson, 400, 'BAD_INPUT', '非法 JSON');
    const huge = await api(srv.base, `/api/tree/${treeA.id}/wish`, {
      method: 'POST',
      raw: '{"wish":"' + 'x'.repeat(9000) + '"}',
      token: s.token,
    });
    expectError(huge, 400, 'BAD_INPUT', '超大 body');

    // slot 不复用：访客删掉自己的 → 再写，slot 继续增加
    const own = await getTree(srv.base, treeA.id, { token: visitor.token });
    const wishId = own.json.mine[0].id;
    const oldSlot = own.json.mine[0].slot;
    assert.equal((await api(srv.base, `/api/tree/${treeA.id}/wish/${wishId}`, { method: 'DELETE', token: visitor.token })).status, 200);
    const again = await addWish(srv.base, treeA.id, visitor.token, '删掉再写一条');
    assert.equal(again.status, 201, again.text);
    assert.ok(again.json.ornament.slot > oldSlot, `slot 不应复用：${oldSlot} → ${again.json.ornament.slot}`);
  } finally {
    await srv.stop();
  }

  // TREE_FULL：夹具树已有 999 条祝福
  serverSeq += 1;
  const fullDir = join(TMP_ROOT, `full-${serverSeq}`);
  await mkdir(fullDir, { recursive: true });
  const fullFile = join(fullDir, 'wishes.json');
  const fullWishes = [];
  for (let slot = 0; slot < 999; slot += 1) {
    fullWishes.push(wishRecord({ slot, cid: cidFor(slot + 1), wish: `满树祝福 ${slot}` }));
  }
  await writeFile(fullFile, JSON.stringify(v2Fixture({ fulltree: makeTreeFixture({ id: 'fulltree', hostName: '满树', wishes: fullWishes, creatorCid: cidFor(9999) }) })), 'utf8');
  const full = await startServer({ DATA_FILE: fullFile, RATE_LIMIT_PER_HOUR: '1000' });
  try {
    const health = await api(full.base, '/api/health');
    assert.equal(health.json.trees, 1);
    assert.equal(health.json.wishes, 999);
    const u = await session(full.base);
    expectError(await addWish(full.base, 'fulltree', u.token, '满了还想挂'), 409, 'TREE_FULL', '999 满树');
  } finally {
    await full.stop();
  }
});

test('改删祝福 + 树主改名：作者/树主权限、校验、点亮前限制', async () => {
  const srv = await startServer({ RATE_LIMIT_PER_HOUR: '1000' });
  const owner = await session(srv.base);
  const visitor = await session(srv.base);
  const stranger = await session(srv.base);
  try {
    const tree = (await createTree(srv.base, owner.token, '小粉')).json.tree;
    const created = await addWish(srv.base, tree.id, visitor.token, '原始祝福', { name: '丙' });
    const wishId = created.json.ornament.id;

    // 树主不能改别人的祝福（404）
    expectError(await api(srv.base, `/api/tree/${tree.id}/wish/${wishId}`, { method: 'PATCH', body: { wish: 'x' }, token: owner.token }), 404, 'NOT_FOUND', '树主改他人祝福');
    // 陌生人不能改/删
    expectError(await api(srv.base, `/api/tree/${tree.id}/wish/${wishId}`, { method: 'DELETE', token: stranger.token }), 404, 'NOT_FOUND', '陌生人删祝福');

    // 作者本人可改
    const patched = await api(srv.base, `/api/tree/${tree.id}/wish/${wishId}`, { method: 'PATCH', body: { wish: '改过的祝福', shape: 'snowflake' }, token: visitor.token });
    assert.equal(patched.status, 200, patched.text);
    assert.equal(patched.json.ornament.wish, '改过的祝福');
    assert.equal(patched.json.ornament.shape, 'snowflake');
    assertFullOrnament(patched.json.ornament, 'PATCH 回包');
    expectError(await api(srv.base, `/api/tree/${tree.id}/wish/${wishId}`, { method: 'PATCH', body: { wish: '' }, token: visitor.token }), 400, 'BAD_INPUT', 'PATCH 空祝福');
    expectError(await api(srv.base, `/api/tree/${tree.id}/wish/${wishId}`, { method: 'PATCH', body: {}, token: visitor.token }), 400, 'BAD_INPUT', 'PATCH 无字段');

    // 作者本人可删
    const deleted = await api(srv.base, `/api/tree/${tree.id}/wish/${wishId}`, { method: 'DELETE', token: visitor.token });
    assert.equal(deleted.status, 200, deleted.text);
    assert.equal(deleted.json.total, 0);

    // 不存在的树：GET/PATCH/写祝福/删祝福 都 404
    expectError(await getTree(srv.base, 'nosuch01'), 404, 'NOT_FOUND', '不存在的树 GET');
    expectError(await api(srv.base, '/api/tree/nosuch01', { method: 'PATCH', body: { hostName: '新名' }, token: owner.token }), 404, 'NOT_FOUND', '不存在的树改名');
    expectError(await addWish(srv.base, 'nosuch01', visitor.token, '写不存在的树'), 404, 'NOT_FOUND', '不存在的树写祝福');
    expectError(await api(srv.base, '/api/tree/nosuch01/wish/o_abcdef', { method: 'DELETE', token: visitor.token }), 404, 'NOT_FOUND', '不存在的树删祝福');

    // 树主改名
    const renamed = await api(srv.base, `/api/tree/${tree.id}`, { method: 'PATCH', body: { hostName: '大粉' }, token: owner.token });
    assert.equal(renamed.status, 200, renamed.text);
    assert.equal(renamed.json.tree.title, '大粉的圣诞树');
    assert.equal(renamed.json.tree.hostName, '大粉');
    expectError(await api(srv.base, `/api/tree/${tree.id}`, { method: 'PATCH', body: { hostName: '别人改名' }, token: visitor.token }), 404, 'NOT_FOUND', '非树主改名');
    expectError(await api(srv.base, `/api/tree/${tree.id}`, { method: 'PATCH', body: { hostName: '' }, token: owner.token }), 400, 'BAD_INPUT', '空名字改名');
    const page = await getTree(srv.base, tree.id);
    assert.equal(page.json.tree.title, '大粉的圣诞树');
  } finally {
    await srv.stop();
  }
});

test('点亮后：wishes 全量、witness 去重、写操作 LOCKED、ALLOW_AFTER_LIGHT 只放开挂祝福', async () => {
  const srv = await startServer({ RATE_LIMIT_PER_HOUR: '1000' });
  const owner = await session(srv.base);
  const visitor = await session(srv.base);
  let lit = null;
  let loose = null;
  try {
    const tree = (await createTree(srv.base, owner.token, '小粉')).json.tree;
    assert.equal((await addWish(srv.base, tree.id, visitor.token, '点亮后要一起看的祝福', { name: '丙' })).status, 201);
    await srv.stop();

    lit = await startServer({ DATA_DIR: srv.dataDir, LIGHT_AT: '2026-12-05T20:00:00+08:00' });
    const page = await getTree(lit.base, tree.id);
    assert.equal(page.json.phase, 'lit');
    assert.equal(page.json.growth, 1);
    assert.equal(page.json.tree.total, 1);
    assert.equal(page.json.wishes.length, 1);
    assert.equal(page.json.wishes[0].wish, '点亮后要一起看的祝福');
    assertFullOrnament(page.json.wishes[0], '点亮后 wishes');
    assert.deepEqual(page.json.ornaments, page.json.wishes, '点亮后 ornaments 与 wishes 内容应一致');
    assert.ok(!page.text.includes(owner.cid) && !page.text.includes(visitor.cid), '点亮后仍不应出现 cid');
    const asAnonMine = page.json.mine;
    assert.equal(asAnonMine.length, 0);

    // 见证：按 cid 去重
    const w1 = await api(lit.base, `/api/tree/${tree.id}/witness`, { method: 'POST', token: visitor.token });
    assert.equal(w1.status, 200, w1.text);
    assert.equal(w1.json.ordinal, 1);
    assert.equal(w1.json.witnessed, 1);
    const w1again = await api(lit.base, `/api/tree/${tree.id}/witness`, { method: 'POST', token: visitor.token });
    assert.equal(w1again.json.ordinal, 1);
    assert.equal(w1again.json.witnessed, 1);
    const w2 = await api(lit.base, `/api/tree/${tree.id}/witness`, { method: 'POST', token: owner.token });
    assert.equal(w2.json.ordinal, 2);
    assert.equal(w2.json.witnessed, 2);
    expectError(await api(lit.base, `/api/tree/${tree.id}/witness`, { method: 'POST' }), 401, 'UNAUTHORIZED', '见证未带 token');
    expectError(await api(lit.base, '/api/tree/nosuch01/witness', { method: 'POST', token: visitor.token }), 404, 'NOT_FOUND', '不存在的树见证');

    // 点亮后写操作全部 LOCKED
    const lateVisitor = await session(lit.base);
    expectError(await addWish(lit.base, tree.id, lateVisitor.token, '点亮后补挂'), 409, 'LOCKED', '点亮后挂祝福');
    expectError(await createTree(lit.base, lateVisitor.token, '点亮后种树'), 409, 'LOCKED', '点亮后种树');
    expectError(await api(lit.base, `/api/tree/${tree.id}`, { method: 'PATCH', body: { hostName: '改名' }, token: owner.token }), 409, 'LOCKED', '点亮后改名');

    // ALLOW_AFTER_LIGHT=1：只放开 POST 挂祝福；种树/改名/改删仍 LOCKED
    loose = await startServer({ DATA_DIR: srv.dataDir, LIGHT_AT: '2026-12-05T20:00:00+08:00', ALLOW_AFTER_LIGHT: '1' });
    const allowed = await addWish(loose.base, tree.id, lateVisitor.token, '放开后挂上的祝福');
    assert.equal(allowed.status, 201, allowed.text);
    const pageAfter = await getTree(loose.base, tree.id);
    assert.equal(pageAfter.json.wishes.length, 2);
    expectError(await createTree(loose.base, lateVisitor.token, '还是不能种树'), 409, 'LOCKED', '放开后种树');
    const own = pageAfter.json.wishes.find((item) => item.wish === '放开后挂上的祝福');
    expectError(await api(loose.base, `/api/tree/${tree.id}/wish/${own.id}`, { method: 'PATCH', body: { wish: 'x' }, token: lateVisitor.token }), 409, 'LOCKED', '放开后改祝福');
    expectError(await api(loose.base, `/api/tree/${tree.id}/wish/${own.id}`, { method: 'DELETE', token: lateVisitor.token }), 409, 'LOCKED', '放开后删祝福');
  } finally {
    await srv.stop();
    if (lit) await lit.stop();
    if (loose) await loose.stop();
  }
});

test('witness 点亮前 409 + health 计数 + /api/state 已移除 + 静态回退', async () => {
  const srv = await startServer();
  const owner = await session(srv.base);
  try {
    const tree = (await createTree(srv.base, owner.token, '小粉')).json.tree;
    expectError(await api(srv.base, `/api/tree/${tree.id}/witness`, { method: 'POST', token: owner.token }), 409, 'LOCKED', '点亮前见证');
    const health = await api(srv.base, '/api/health');
    assert.deepEqual(Object.keys(health.json).sort(), ['now', 'ok', 'phase', 'trees', 'wishes']);
    assert.equal(health.json.trees, 1);
    assert.equal(health.json.wishes, 0);
    expectError(await api(srv.base, '/api/state'), 404, 'NOT_FOUND', 'v1 /api/state 已移除');
    expectError(await getTree(srv.base, 'nosuch01'), 404, 'NOT_FOUND', '不存在的树');
  } finally {
    await srv.stop();
  }

  // 静态服务：/t/<id> 回退 index.html
  serverSeq += 1;
  const staticDir = join(TMP_ROOT, `static-${serverSeq}`);
  await mkdir(join(staticDir, 'js'), { recursive: true });
  await writeFile(join(staticDir, 'index.html'), '<!doctype html><title>INDEX_MARKER</title>', 'utf8');
  const stat = await startServer({ PUBLIC_DIR: staticDir });
  try {
    const home = await api(stat.base, '/');
    assert.equal(home.status, 200);
    assert.ok(home.text.includes('INDEX_MARKER'));
    assert.equal(home.headers.get('cache-control'), 'no-store');
    const treePage = await api(stat.base, '/t/abcd1234');
    assert.equal(treePage.status, 200);
    assert.ok(treePage.text.includes('INDEX_MARKER'), '/t/<id> 应回退 index.html');
    assert.match(treePage.headers.get('content-type') || '', /text\/html/);
  } finally {
    await stat.stop();
  }
});

test('管理页/管理 API：树列表 + 全量祝福 + 删除 + 转义 + 鉴权', async () => {
  const closed = await startServer();
  try {
    const page = await api(closed.base, '/admin?key=whatever');
    assert.equal(page.status, 404);
    expectError(await api(closed.base, '/api/admin/trees'), 404, 'NOT_FOUND', '未配置时管理 JSON');
    expectError(await api(closed.base, '/api/admin/tree/someid', { method: 'DELETE' }), 404, 'NOT_FOUND', '未配置时删树');
  } finally {
    await closed.stop();
  }

  const adminKey = 'k3y-<&>';
  const srv = await startServer({ ADMIN_KEY: adminKey, RATE_LIMIT_PER_HOUR: '1000' });
  const a = await session(srv.base);
  const b = await session(srv.base);
  const c = await session(srv.base);
  try {
    const tree1 = (await createTree(srv.base, a.token, '小粉')).json.tree;
    const tree2 = (await createTree(srv.base, b.token, '阿橘')).json.tree;
    const xssWish = '<script>alert(1)</script>';
    const xssName = '"><i>';
    assert.equal((await addWish(srv.base, tree1.id, c.token, xssWish, { name: xssName })).status, 201);
    assert.equal((await addWish(srv.base, tree2.id, c.token, '普通祝福')).status, 201);

    const keyQuery = `key=${encodeURIComponent(adminKey)}`;
    const json = await api(srv.base, `/api/admin/trees?${keyQuery}`);
    assert.equal(json.status, 200, json.text);
    assert.equal(json.json.totalTrees, 2);
    assert.equal(json.json.totalWishes, 2);
    assert.equal(json.json.trees.length, 2);
    for (const tree of json.json.trees) {
      assert.equal(typeof tree.sharePath, 'string');
      assert.match(tree.sharePath, /^\/t\/[a-z0-9]{8}$/);
    }
    expectError(await api(srv.base, '/api/admin/trees'), 401, 'UNAUTHORIZED', '无 key');
    expectError(await api(srv.base, `/api/admin/trees?key=wrong`), 401, 'UNAUTHORIZED', '错 key');

    const page = await api(srv.base, `/admin?${keyQuery}`);
    assert.equal(page.status, 200, page.text.slice(0, 200));
    assert.match(page.headers.get('content-type') || '', /text\/html/);
    assert.ok(page.text.includes('所有树'), '管理页应有树列表');
    assert.ok(page.text.includes('全部祝福'), '管理页应有祝福列表');
    assert.ok(page.text.includes('小粉的圣诞树') && page.text.includes('阿橘的圣诞树'));
    assert.ok(page.text.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'wish 必须 HTML 转义');
    assert.ok(!page.text.includes('<script>alert(1)</script>'), '出现了未转义的 <script>！');
    assert.ok(!page.text.includes(xssName), '出现了未转义的署名！');
    assert.ok(!page.text.includes('<script'), '管理页不应有内联脚本');
    assert.ok(!page.text.includes('愿望'), '管理页文案应统一为「祝福」');
    assert.match(page.text, /action="\/api\/admin\/tree\/[a-z0-9]{8}\?key=k3y-%3C%26%3E"/, '删树表单 action 应带 key');
    assert.match(page.text, /action="\/api\/admin\/tree\/[a-z0-9]{8}\/wish\/o_[0-9a-z]+\?key=/, '删祝福表单 action 应带 key');

    // 删单条（表单 POST）：从管理页解析出删除表单
    const adminTreeJson = await api(srv.base, `/admin?${keyQuery}`);
    const match = /\/api\/admin\/tree\/([a-z0-9]{8})\/wish\/(o_[0-9a-z]+)\?key=/.exec(adminTreeJson.text);
    assert.ok(match, '管理页应能解析出删除祝福的表单');
    const [, matchedTreeId, matchedWishId] = match;
    const delWish = await api(srv.base, `/api/admin/tree/${matchedTreeId}/wish/${matchedWishId}?${keyQuery}`, { method: 'POST' });
    assert.equal(delWish.status, 200, delWish.text);
    assert.equal(delWish.json.wishes, 1);
    expectError(await api(srv.base, `/api/admin/tree/${matchedTreeId}/wish/${matchedWishId}?${keyQuery}`, { method: 'DELETE' }), 404, 'NOT_FOUND', '重复删除祝福');

    // 删整棵树
    const delTree = await api(srv.base, `/api/admin/tree/${tree2.id}?${keyQuery}`, { method: 'POST' });
    assert.equal(delTree.status, 200, delTree.text);
    assert.equal(delTree.json.trees, 1);
    const afterHealth = await api(srv.base, '/api/health');
    assert.equal(afterHealth.json.trees, 1);
    expectError(await api(srv.base, `/api/admin/tree/${tree2.id}?${keyQuery}`, { method: 'DELETE' }), 404, 'NOT_FOUND', '重复删树');
    expectError(await api(srv.base, `/api/admin/tree/${tree2.id}?key=wrong`, { method: 'DELETE' }), 401, 'UNAUTHORIZED', '错 key 删树');
  } finally {
    await srv.stop();
  }
});

test('旧 v1 数据迁移：legacy 树可访问、祝福不丢、无主（不能改名）', async () => {
  // 1) 有 site.hostName 的 v1 数据
  serverSeq += 1;
  const dir = join(TMP_ROOT, `legacy-${serverSeq}`);
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'wishes.json');
  const oldCids = [cidFor(1), cidFor(2), cidFor(3)];
  const oldWishes = oldCids.map((cid, slot) => wishRecord({ slot, cid, wish: `旧版祝福 ${slot}`, name: `老朋友${slot}` }));
  await writeFile(file, JSON.stringify(legacyFixture({
    siteHostName: '小粉',
    wishes: oldWishes,
    witnesses: oldCids.map((cid) => ({ cid, at: Date.parse('2026-12-05T11:00:00+08:00') })),
  })), 'utf8');

  const srv = await startServer({ DATA_FILE: file });
  try {
    const health = await api(srv.base, '/api/health');
    assert.equal(health.json.trees, 1, 'v1 数据应迁移为 1 棵树');
    assert.equal(health.json.wishes, 3, '旧祝福不能丢');

    const page = await getTree(srv.base, 'legacy');
    assert.equal(page.status, 200, '迁移后 /t/legacy 应可访问');
    assert.equal(page.json.tree.id, 'legacy');
    assert.equal(page.json.tree.hostName, '小粉');
    assert.equal(page.json.tree.title, '小粉的圣诞树');
    assert.equal(page.json.tree.total, 3);
    assert.equal(page.json.tree.witnessed, 3, '旧见证迁移到 witnessCids');
    assert.equal(page.json.wishes, null);
    for (const item of page.json.ornaments) assertBareOrnament(item, '迁移后裸挂饰');
    assert.ok(!page.text.includes('旧版祝福 0'), '点亮前迁移数据也不能泄漏祝福文字');

    // 新访客可以在 legacy 树上写 1 条
    const visitor = await session(srv.base);
    const added = await addWish(srv.base, 'legacy', visitor.token, '迁移之后挂的祝福');
    assert.equal(added.status, 201, added.text);
    assert.equal(added.json.total, 4);

    // 旧树没有 creatorCid → 无主，不能改名（404）
    const someCid = await session(srv.base);
    expectError(await api(srv.base, '/api/tree/legacy', { method: 'PATCH', body: { hostName: '改名' }, token: someCid.token }), 404, 'NOT_FOUND', '无主 legacy 树改名');

    // 管理员能看到旧祝福全文（先停掉当前服务，避免两个进程同时读写同一文件）
    await srv.stop();
    const adminSrv = await startServer({ DATA_FILE: file, ADMIN_KEY: 'legacy-key' });
    try {
      const adminPage = await api(adminSrv.base, '/admin?key=legacy-key');
      assert.equal(adminPage.status, 200);
      assert.ok(adminPage.text.includes('旧版祝福 0'), '管理员应看到旧祝福文字');
      assert.ok(adminPage.text.includes('老朋友0'), '管理员应看到旧署名');
    } finally {
      await adminSrv.stop();
    }
  } finally {
    await srv.stop();
  }

  // 2) 没有 site.hostName 的 v1 数据 → hostName 回落「老朋友」
  serverSeq += 1;
  const dir2 = join(TMP_ROOT, `legacy2-${serverSeq}`);
  await mkdir(dir2, { recursive: true });
  const file2 = join(dir2, 'wishes.json');
  await writeFile(file2, JSON.stringify(legacyFixture({ wishes: [wishRecord({ slot: 0, cid: cidFor(7), wish: '无主旧祝福' })] })), 'utf8');
  const srv2 = await startServer({ DATA_FILE: file2 });
  try {
    const page = await getTree(srv2.base, 'legacy');
    assert.equal(page.json.tree.hostName, '老朋友');
    assert.equal(page.json.tree.title, '老朋友的圣诞树');
  } finally {
    await srv2.stop();
  }
});

test('重启持久化 + 损坏文件容错', async () => {
  const srv = await startServer();
  const a = await session(srv.base);
  const b = await session(srv.base);
  let restarted = null;
  try {
    const treeA = (await createTree(srv.base, a.token, '甲的树')).json.tree;
    const treeB = (await createTree(srv.base, b.token, '乙的树')).json.tree;
    assert.equal((await addWish(srv.base, treeA.id, b.token, '乙给甲的祝福')).status, 201);
    assert.equal((await addWish(srv.base, treeB.id, a.token, '甲给乙的祝福')).status, 201);
    const dataFile = srv.dataFile;
    await srv.stop();

    const disk = JSON.parse(await readFile(dataFile, 'utf8'));
    assert.equal(disk.version, 2, '落盘应是 v2 结构');
    assert.equal(Object.keys(disk.trees).length, 2);
    assert.equal(disk.trees[treeA.id].wishes.length, 1);

    restarted = await startServer({ DATA_DIR: srv.dataDir });
    const health = await api(restarted.base, '/api/health');
    assert.equal(health.json.trees, 2);
    assert.equal(health.json.wishes, 2);
    const pageA = await getTree(restarted.base, treeA.id, { token: b.token });
    assert.equal(pageA.json.mine.length, 1);
    assert.equal(pageA.json.mine[0].wish, '乙给甲的祝福');
    const myA = await api(restarted.base, '/api/my', { token: a.token });
    assert.equal(myA.json.tree.id, treeA.id);
  } finally {
    await srv.stop();
    if (restarted) await restarted.stop();
  }

  // 损坏文件：改名 .corrupt-* 后以空树启动
  serverSeq += 1;
  const corruptDir = join(TMP_ROOT, `corrupt-${serverSeq}`);
  await mkdir(corruptDir, { recursive: true });
  const corruptFile = join(corruptDir, 'wishes.json');
  await writeFile(corruptFile, '{ this is not json', 'utf8');
  const tolerant = await startServer({ DATA_FILE: corruptFile });
  try {
    const health = await api(tolerant.base, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.trees, 0);
    const names = await readdir(corruptDir);
    assert.ok(names.some((name) => name.startsWith('wishes.json.corrupt-')), '损坏文件应改名保留');
    const u = await session(tolerant.base);
    assert.equal((await createTree(tolerant.base, u.token, '损坏之后')).status, 201);
  } finally {
    await tolerant.stop();
  }
});

test('Upstash 模式：多树读写、重启不丢、两实例并发不丢数据', async () => {
  const mock = await startMockUpstash();
  let srv = null;
  let srv2 = null;
  try {
    srv = await startServer({ UPSTASH_REDIS_REST_URL: mock.url, UPSTASH_REDIS_REST_TOKEN: mock.token, RATE_LIMIT_PER_HOUR: '1000' });
    const a = await session(srv.base);
    const b = await session(srv.base);
    const treeA = (await createTree(srv.base, a.token, '甲的树')).json.tree;
    assert.equal((await addWish(srv.base, treeA.id, b.token, 'Redis 里的祝福')).status, 201);
    const stored = JSON.parse(mock.raw('tree:state:v1'));
    assert.equal(stored.version, 2, 'Upstash 快照应是 v2');
    assert.equal(stored.trees[treeA.id].wishes.length, 1);

    // 两个实例共用一个 Redis：并发种两棵不同的树 + 写两条祝福，CAS 不应丢数据
    srv2 = await startServer({ UPSTASH_REDIS_REST_URL: mock.url, UPSTASH_REDIS_REST_TOKEN: mock.token, RATE_LIMIT_PER_HOUR: '1000' });
    const c1 = await session(srv.base);
    const c2 = await session(srv2.base);
    const [r1, r2] = await Promise.all([
      createTree(srv.base, c1.token, '并发树一'),
      createTree(srv2.base, c2.token, '并发树二'),
    ]);
    assert.equal(r1.status, 201, r1.text);
    assert.equal(r2.status, 201, r2.text);
    const treeC = r1.json.tree;
    const treeD = r2.json.tree;
    const w1 = await session(srv.base);
    const w2 = await session(srv2.base);
    await Promise.all([
      addWish(srv.base, treeD.id, w1.token, '给并发树二'),
      addWish(srv2.base, treeC.id, w2.token, '给并发树一'),
    ]);
    const total = await waitFor(async () => {
      const h = await api(srv.base, '/api/health');
      return h.json.trees === 3 && h.json.wishes === 3 ? 3 : null;
    });
    assert.equal(total, 3, '两个实例最终应看到 3 棵树 / 3 条祝福');
    assert.equal(JSON.parse(mock.raw('tree:state:v1')).trees[treeC.id].wishes.length, 1);

    // 模拟 PaaS 重启
    const tokenA = a.token;
    await srv.stop();
    srv = null;
    await srv2.stop();
    srv2 = null;
    srv = await startServer({ UPSTASH_REDIS_REST_URL: mock.url, UPSTASH_REDIS_REST_TOKEN: mock.token });
    const health = await api(srv.base, '/api/health');
    assert.equal(health.json.trees, 3);
    assert.equal(health.json.wishes, 3);
    const my = await api(srv.base, '/api/my', { token: tokenA });
    assert.equal(my.json.tree.id, treeA.id, '重启后无状态 token 仍能认出本人');
  } finally {
    if (srv) await srv.stop();
    if (srv2) await srv2.stop();
    await mock.stop();
  }
});

test('限流：写祝福 20/小时、种树 5/小时，非法请求不占额度', async () => {
  const srv = await startServer({ RATE_LIMIT_PER_HOUR: '3', MAX_TREES_PER_IP_HOUR: '1000' });
  const owner = await session(srv.base);
  const tree = (await createTree(srv.base, owner.token, '限流树')).json.tree;
  try {
    const users = [];
    for (let index = 0; index < 4; index += 1) users.push(await session(srv.base));
    for (let index = 0; index < 3; index += 1) {
      const res = await addWish(srv.base, tree.id, users[index].token, `限流内 ${index}`, {}, '10.9.9.9');
      assert.equal(res.status, 201, res.text);
    }
    const blocked = await addWish(srv.base, tree.id, users[3].token, '第 4 条', {}, '10.9.9.9');
    expectError(blocked, 429, 'RATE_LIMITED', '第 4 次写');
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    const otherIp = await addWish(srv.base, tree.id, users[3].token, '换 IP 写', {}, '10.9.9.10');
    assert.equal(otherIp.status, 201, '限流只针对该 IP');
    // 非法请求不消耗额度
    const extra = await session(srv.base);
    expectError(await addWish(srv.base, tree.id, extra.token, '', {}, '10.9.9.11'), 400, 'BAD_INPUT', '非法请求');
    const okAfterInvalid = await addWish(srv.base, tree.id, extra.token, '非法之后仍可写', {}, '10.9.9.11');
    assert.equal(okAfterInvalid.status, 201, '校验失败不应占用频率额度');
  } finally {
    await srv.stop();
  }

  const treeLimited = await startServer({ MAX_TREES_PER_IP_HOUR: '2', RATE_LIMIT_PER_HOUR: '1000' });
  try {
    const first = await session(treeLimited.base);
    const second = await session(treeLimited.base);
    const third = await session(treeLimited.base);
    assert.equal((await createTree(treeLimited.base, first.token, '第一棵', '10.9.9.20')).status, 201);
    assert.equal((await createTree(treeLimited.base, second.token, '第二棵', '10.9.9.20')).status, 201);
    const blocked = await createTree(treeLimited.base, third.token, '第三棵', '10.9.9.20');
    expectError(blocked, 429, 'RATE_LIMITED', '同 IP 第 3 棵树');
    const otherIp = await createTree(treeLimited.base, third.token, '换个 IP 种树', '10.9.9.21');
    assert.equal(otherIp.status, 201, '换 IP 应能继续种树');
  } finally {
    await treeLimited.stop();
  }
});

test('seed.mjs：多树演示数据（--trees 2 --wishes 3）', async () => {
  const srv = await startServer({ ADMIN_KEY: 'seed-key' });
  try {
    const run = await runSeed(['--base', srv.base, '--trees', '2', '--wishes', '3', '--quiet']);
    assert.equal(run.code, 0, `seed 退出码 ${run.code}\nstdout:\n${run.stdout}\nstderr:\n${run.stderr}`);
    const health = await api(srv.base, '/api/health');
    assert.equal(health.json.trees, 2);
    assert.equal(health.json.wishes, 6);

    const disk = JSON.parse(await readFile(join(srv.dataDir, 'wishes.json'), 'utf8'));
    assert.equal(disk.version, 2);
    const trees = Object.values(disk.trees);
    assert.equal(trees.length, 2);
    for (const tree of trees) {
      assert.match(tree.id, /^[a-z0-9]{8}$/);
      assert.equal(tree.title, `${tree.hostName}的圣诞树`);
      assert.equal(tree.wishes.length, 3);
      const cids = tree.wishes.map((item) => item.cid);
      assert.equal(new Set(cids).size, 3, '同一棵树里写手 cid 必须互不相同');
      for (const wish of tree.wishes) {
        assert.ok(codePointLength(wish.wish) >= 1 && codePointLength(wish.wish) <= 60);
        assert.ok(codePointLength(wish.name) <= 12);
      }
    }

    // dry-run 不写入
    const dry = await runSeed(['--base', srv.base, '--trees', '2', '--wishes', '2', '--quiet', '--dry-run']);
    assert.equal(dry.code, 0, dry.stderr);
    assert.equal((await api(srv.base, '/api/health')).json.trees, 2);
    assert.equal((await api(srv.base, '/api/health')).json.wishes, 6);

    // 连不上时给出可读错误
    const offline = await runSeed(['--base', 'http://127.0.0.1:1', '--trees', '1', '--wishes', '1'], 30000);
    assert.equal(offline.code, 2, `连不上时 seed 应以 2 退出，实际 ${offline.code}\n${offline.stderr}`);
    assert.ok(offline.stderr.includes('连不上'), offline.stderr);
  } finally {
    await srv.stop();
  }
});

// ---------------------------------------------------------------------------

async function waitFor(fn, timeoutMs = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolveWait) => setTimeout(resolveWait, 150));
  }
  return null;
}

/** 最小 Upstash Redis REST 模拟：GET / SET [NX] / DEL / EVAL(CAS) */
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
    async stop() {
      mockServers.delete(handle);
      await new Promise((resolveClose) => server.close(resolveClose));
    },
  };
  mockServers.add(handle);
  return handle;
}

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
