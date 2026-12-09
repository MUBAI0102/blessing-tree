// HTTP API v2（多树，docs/MULTI-TREE.md §5）。所有 /api/* 与 /admin 的入口都在这里。
// 产品硬规则：点亮前 /api/tree/:id 只返回裸挂饰 + 本人的 mine，绝不下发他人 wish/name/cid。
import { RATE_WINDOW_MS } from './config.mjs';
import { signToken, verifyToken, createCid, safeEqualString } from './auth.mjs';
import { clientIp, readJsonBody, sendJson, sendError, sendText, writeHead } from './http.mjs';
import { serializeBare, serializeFull, treeSummary, sharePath } from './serialize.mjs';
import { validateCreateWish, validatePatchWish, validateHostName, validateBackground, isValidCid } from './validate.mjs';
import { HttpError, badInput, unauthorized, locked, notFound, treeExists } from './errors.mjs';
import { renderAdminPage, renderAdminError } from './render.mjs';
import { createRateLimiter } from './ratelimit.mjs';

const BEARER_RE = /^Bearer\s+(\S+)$/i;
const TREE_ID_PATTERN = '[a-z0-9]{3,16}';
const TREE_RE = new RegExp(`^/api/tree/(${TREE_ID_PATTERN})$`);
const TREE_WISH_RE = new RegExp(`^/api/tree/(${TREE_ID_PATTERN})/wish$`);
const TREE_WISH_ITEM_RE = new RegExp(`^/api/tree/(${TREE_ID_PATTERN})/wish/([^/]+)$`);
const TREE_WITNESS_RE = new RegExp(`^/api/tree/(${TREE_ID_PATTERN})/witness$`);
const ADMIN_TREE_RE = new RegExp(`^/api/admin/tree/(${TREE_ID_PATTERN})$`);
const ADMIN_TREE_WISH_RE = new RegExp(`^/api/admin/tree/(${TREE_ID_PATTERN})/wish/([^/]+)$`);

function rateLimited(retryAfter) {
  return new HttpError(429, 'RATE_LIMITED', '操作太频繁了，请稍后再试', {
    headers: { 'Retry-After': String(Math.max(1, retryAfter | 0)) },
  });
}

/** 从请求里取 token；不信任任何自报 cid */
function bearerToken(req) {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = BEARER_RE.exec(header.trim());
  return match ? match[1] : null;
}

/**
 * @param {{config: any, clock: any, store: any, log: (msg:string)=>void}} deps
 */
export function createApp({ config, clock, store, log = () => {} }) {
  const limiter = createRateLimiter({ limit: config.rateLimitPerHour, windowMs: RATE_WINDOW_MS });
  const treeLimiter = createRateLimiter({ limit: config.maxTreesPerIpHour, windowMs: RATE_WINDOW_MS });

  function requireCid(req) {
    const token = bearerToken(req);
    if (!token) throw unauthorized('需要身份凭证，请先调用 /api/session');
    const cid = verifyToken(token, config.secret);
    if (!cid) throw unauthorized('身份凭证无效，请重新获取');
    return cid;
  }

  function optionalCid(req) {
    const token = bearerToken(req);
    if (!token) return null;
    return verifyToken(token, config.secret);
  }

  /** 通用写操作限流（每 IP 每小时 20 次），返回 IP 供成功后计数 */
  function guardRate(req) {
    const ip = clientIp(req, config);
    const quota = limiter.check(ip);
    if (!quota.ok) throw rateLimited(quota.retryAfter);
    return ip;
  }

  function markRate(ip) {
    limiter.hit(ip);
  }

  /** 种树额外限流（每 IP 每小时 5 次） */
  function guardTreeRate(req) {
    const ip = clientIp(req, config);
    const quota = treeLimiter.check(ip);
    if (!quota.ok) throw rateLimited(quota.retryAfter);
    return ip;
  }

  function markTreeRate(ip) {
    treeLimiter.hit(ip);
  }

  function treeByIdOr404(treeId) {
    const tree = store.treeById(treeId);
    if (!tree) throw notFound('找不到这棵树');
    return tree;
  }

  /** 每棵树自己的 growth：从 createdAt 长到统一点亮，4 位小数 */
  function growthOfTree(tree, now) {
    if (now >= config.lightAt) return 1;
    const span = config.lightAt - tree.createdAt;
    if (!(span > 0)) return 0;
    const raw = (now - tree.createdAt) / span;
    const clamped = Math.min(1, Math.max(0, raw));
    return Math.round(clamped * 10000) / 10000;
  }

  /** GET /api/tree/:id 的完整响应 */
  function treePagePayload(tree, cid) {
    const now = clock.now();
    const phase = clock.phaseOf(now);
    const lit = phase === 'lit';
    const all = tree.wishes;
    return {
      now,
      phase,
      growth: lit ? 1 : growthOfTree(tree, now),
      lightAt: config.lightAt,
      tree: treeSummary(tree, cid),
      ornaments: all.map(lit ? serializeFull : serializeBare),
      mine: cid ? all.filter((item) => item.cid === cid).map(serializeFull) : [],
      wishes: lit ? all.map(serializeFull) : null,
    };
  }

  /** POST /api/session */
  async function handleSession(req, res) {
    const body = await readJsonBody(req, config.bodyLimitBytes);
    const requested = typeof body.cid === 'string' && isValidCid(body.cid.trim()) ? body.cid.trim() : null;
    const cid = requested || createCid();
    sendJson(res, 200, { cid, token: signToken(cid, config.secret), now: clock.now() });
  }

  /** GET /api/health */
  async function handleHealth(res) {
    await store.refresh();
    const now = clock.now();
    sendJson(res, 200, {
      ok: true,
      phase: clock.phaseOf(now),
      now,
      trees: store.treeCount,
      wishes: store.wishCount,
    });
  }

  /** POST /api/tree（每人 1 棵，点亮后关闭） */
  async function handleCreateTree(req, res) {
    const cid = requireCid(req);
    const now = clock.now();
    if (clock.phaseOf(now) === 'lit') {
      req.resume();
      throw locked('点亮后就不能再种树了');
    }
    const body = await readJsonBody(req, config.bodyLimitBytes);
    const validated = validateHostName(body.hostName);
    if (!validated.ok) throw badInput(validated.message);
    const background = validateBackground(body.background);
    if (!background.ok) throw badInput(background.message);

    const ip = guardRate(req);
    guardTreeRate(req);
    const result = await store.createTree({
      hostName: validated.value,
      background: background.value,
      cid,
      at: now,
    });
    if (!result.created) {
      const existing = result.tree;
      throw treeExists('你已经有一棵树了', {
        tree: treeSummary(existing, cid),
        sharePath: sharePath(existing.id),
      });
    }
    markRate(ip);
    markTreeRate(ip);
    sendJson(res, 201, {
      ok: true,
      tree: treeSummary(result.tree, cid),
      sharePath: sharePath(result.tree.id),
      now: clock.now(),
    });
  }

  /** GET /api/my */
  async function handleMyTree(req, res) {
    const cid = requireCid(req);
    await store.refresh();
    const tree = store.myTree(cid);
    sendJson(res, 200, { tree: tree ? treeSummary(tree, cid) : null, now: clock.now() });
  }

  /** GET /api/tree/:id（可选 auth） */
  async function handleGetTree(req, res, treeId) {
    await store.refresh();
    const tree = treeByIdOr404(treeId);
    const cid = optionalCid(req);
    sendJson(res, 200, treePagePayload(tree, cid));
  }

  /** POST /api/tree/:id/wish */
  async function handleCreateWish(req, res, treeId) {
    const cid = requireCid(req);
    const now = clock.now();
    if (clock.phaseOf(now) === 'lit' && !config.allowAfterLight) {
      req.resume();
      throw locked('祝福树已经点亮，挂祝福的入口已封存');
    }
    const body = await readJsonBody(req, config.bodyLimitBytes);
    const validated = validateCreateWish(body);
    if (!validated.ok) throw badInput(validated.message);

    const ip = guardRate(req);
    const record = await store.addWish(treeId, cid, validated.value, now);
    markRate(ip);
    const tree = store.treeById(treeId);
    sendJson(res, 201, {
      ok: true,
      total: tree.wishes.length,
      mineCount: tree.wishes.reduce((total, item) => (item.cid === cid ? total + 1 : total), 0),
      ornament: serializeFull(record),
      tree: treeSummary(tree, cid),
      now: clock.now(),
    });
  }

  /** PATCH /api/tree/:id/wish/:wishId */
  async function handlePatchWish(req, res, treeId, wishId) {
    const cid = requireCid(req);
    if (clock.phaseOf(clock.now()) === 'lit') {
      req.resume();
      throw locked();
    }
    const body = await readJsonBody(req, config.bodyLimitBytes);
    const validated = validatePatchWish(body);
    if (!validated.ok) throw badInput(validated.message);
    const ip = guardRate(req);
    const record = await store.patchWish(treeId, wishId, cid, validated.value);
    markRate(ip);
    sendJson(res, 200, { ok: true, ornament: serializeFull(record), now: clock.now() });
  }

  /** DELETE /api/tree/:id/wish/:wishId */
  async function handleDeleteWish(req, res, treeId, wishId) {
    const cid = requireCid(req);
    if (clock.phaseOf(clock.now()) === 'lit') {
      req.resume();
      throw locked();
    }
    const ip = guardRate(req);
    const total = await store.deleteWish(treeId, wishId, cid);
    markRate(ip);
    sendJson(res, 200, { ok: true, total, now: clock.now() });
  }

  /** PATCH /api/tree/:id（树主改名） */
  async function handleRenameTree(req, res, treeId) {
    const cid = requireCid(req);
    if (clock.phaseOf(clock.now()) === 'lit') {
      req.resume();
      throw locked();
    }
    const body = await readJsonBody(req, config.bodyLimitBytes);
    const validated = validateHostName(body.hostName);
    if (!validated.ok) throw badInput(validated.message);
    const ip = guardRate(req);
    const tree = await store.renameTree(treeId, cid, validated.value);
    markRate(ip);
    sendJson(res, 200, { ok: true, tree: treeSummary(tree, cid), now: clock.now() });
  }

  /** DELETE /api/tree/:id（树主删树 → 可重新种一棵；点亮后关闭） */
  async function handleDeleteTree(req, res, treeId) {
    const cid = requireCid(req);
    if (clock.phaseOf(clock.now()) === 'lit') {
      req.resume();
      throw locked('点亮后就不能删树了');
    }
    const ip = guardRate(req);
    const removedWishes = await store.deleteTree(treeId, cid);
    markRate(ip);
    log(`[audit] 树主删除树 ${treeId}（一并移除 ${removedWishes} 条祝福）`);
    sendJson(res, 200, {
      ok: true,
      removedWishes,
      trees: store.treeCount,
      wishes: store.wishCount,
      now: clock.now(),
    });
  }

  /** POST /api/tree/:id/witness */
  async function handleWitness(req, res, treeId) {
    const cid = requireCid(req);
    const now = clock.now();
    if (clock.phaseOf(now) !== 'lit') throw locked('还没有点亮，等灯亮起来再来');
    const result = await store.addWitness(treeId, cid, now);
    sendJson(res, 200, { ordinal: result.ordinal, witnessed: result.witnessed, now: clock.now() });
  }

  // ---- 管理 -------------------------------------------------------------

  function requireAdmin(req, url) {
    if (!config.adminKey) throw notFound('管理接口未启用');
    const header = req.headers['x-admin-key'];
    const fromHeader = Array.isArray(header) ? header[0] : header;
    const provided = url.searchParams.get('key') || (typeof fromHeader === 'string' ? fromHeader : '');
    if (!provided || !safeEqualString(provided, config.adminKey)) {
      throw unauthorized('管理密钥不正确');
    }
  }

  async function adminTrees(req, res, url) {
    requireAdmin(req, url);
    await store.refresh();
    const trees = store.trees().map((tree) => ({
      id: tree.id,
      title: tree.title,
      hostName: tree.hostName,
      createdAt: tree.createdAt,
      total: tree.wishes.length,
      witnessed: tree.witnessCids.length,
      sharePath: sharePath(tree.id),
    }));
    sendJson(res, 200, {
      ok: true,
      now: clock.now(),
      trees,
      totalTrees: trees.length,
      totalWishes: store.wishCount,
    });
  }

  async function adminDeleteTree(req, res, url, treeId) {
    requireAdmin(req, url);
    const removedWishes = await store.adminDeleteTree(treeId);
    sendJson(res, 200, {
      ok: true,
      removedWishes,
      trees: store.treeCount,
      wishes: store.wishCount,
      now: clock.now(),
    });
  }

  async function adminDeleteWish(req, res, url, treeId, wishId) {
    requireAdmin(req, url);
    const total = await store.adminDeleteWish(treeId, wishId);
    sendJson(res, 200, { ok: true, total, trees: store.treeCount, wishes: store.wishCount, now: clock.now() });
  }

  /** /admin 极简页面：所有树 + 全量祝福 + 删除 */
  async function adminPage(req, res, url) {
    const sendHtml = (status, html) => {
      writeHead(res, status, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': Buffer.byteLength(html),
      });
      res.end(req.method === 'HEAD' ? undefined : html);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendText(res, 405, 'Method Not Allowed');
      return;
    }
    if (!config.adminKey) {
      sendHtml(404, renderAdminError(404, '管理接口未启用（服务器没有配置 ADMIN_KEY）'));
      return;
    }
    const provided = url.searchParams.get('key') || '';
    if (!provided || !safeEqualString(provided, config.adminKey)) {
      sendHtml(401, renderAdminError(401, '管理密钥不正确'));
      return;
    }
    await store.refresh();
    sendHtml(200, renderAdminPage({ config, clock, store }));
  }

  // ---- 路由 -------------------------------------------------------------

  async function routeApi(req, res, url) {
    const { method } = req;
    const pathname = url.pathname;

    if (pathname === '/api/health') {
      if (method !== 'GET') throw notFound('接口不存在');
      await handleHealth(res);
      return;
    }

    if (pathname === '/api/session') {
      if (method !== 'POST') throw notFound('接口不存在');
      await handleSession(req, res);
      return;
    }

    if (pathname === '/api/my') {
      if (method !== 'GET') throw notFound('接口不存在');
      await handleMyTree(req, res);
      return;
    }

    if (pathname === '/api/tree') {
      if (method !== 'POST') throw notFound('接口不存在');
      await handleCreateTree(req, res);
      return;
    }

    const treeMatch = TREE_RE.exec(pathname);
    if (treeMatch) {
      const treeId = decodeId(treeMatch[1]);
      if (method === 'GET') {
        await handleGetTree(req, res, treeId);
        return;
      }
      if (method === 'PATCH') {
        await handleRenameTree(req, res, treeId);
        return;
      }
      if (method === 'DELETE') {
        await handleDeleteTree(req, res, treeId);
        return;
      }
      throw notFound('接口不存在');
    }

    const treeWishMatch = TREE_WISH_RE.exec(pathname);
    if (treeWishMatch) {
      if (method !== 'POST') throw notFound('接口不存在');
      await handleCreateWish(req, res, decodeId(treeWishMatch[1]));
      return;
    }

    const treeWishItemMatch = TREE_WISH_ITEM_RE.exec(pathname);
    if (treeWishItemMatch) {
      const treeId = decodeId(treeWishItemMatch[1]);
      const wishId = decodeId(treeWishItemMatch[2]);
      if (method === 'PATCH') {
        await handlePatchWish(req, res, treeId, wishId);
        return;
      }
      if (method === 'DELETE') {
        await handleDeleteWish(req, res, treeId, wishId);
        return;
      }
      throw notFound('接口不存在');
    }

    const witnessMatch = TREE_WITNESS_RE.exec(pathname);
    if (witnessMatch) {
      if (method !== 'POST') throw notFound('接口不存在');
      await handleWitness(req, res, decodeId(witnessMatch[1]));
      return;
    }

    if (pathname === '/api/admin/trees') {
      if (method !== 'GET') throw notFound('接口不存在');
      await adminTrees(req, res, url);
      return;
    }

    const adminTreeMatch = ADMIN_TREE_RE.exec(pathname);
    if (adminTreeMatch) {
      if (method !== 'DELETE' && method !== 'POST') throw notFound('接口不存在');
      await adminDeleteTree(req, res, url, decodeId(adminTreeMatch[1]));
      return;
    }

    const adminTreeWishMatch = ADMIN_TREE_WISH_RE.exec(pathname);
    if (adminTreeWishMatch) {
      if (method !== 'DELETE' && method !== 'POST') throw notFound('接口不存在');
      await adminDeleteWish(req, res, url, decodeId(adminTreeWishMatch[1]), decodeId(adminTreeWishMatch[2]));
      return;
    }

    throw notFound('接口不存在');
  }

  function decodeId(raw) {
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }

  return {
    /**
     * 处理 /api/* 与 /admin；其它路径返回 false 交给静态服务。
     */
    async handle(req, res, url) {
      try {
        if (url.pathname === '/admin') {
          await adminPage(req, res, url);
          return true;
        }
        if (!url.pathname.startsWith('/api/')) return false;
        await routeApi(req, res, url);
        return true;
      } catch (error) {
        if (!req.readableEnded) req.resume();
        if (res.headersSent) {
          res.end();
          return true;
        }
        if (error instanceof HttpError) {
          sendError(res, error.status, error.code, error.message, error.headers, error.details);
          return true;
        }
        log(`[500] ${req.method} ${url.pathname} ${error && error.stack ? error.stack : error}`);
        sendError(res, 500, 'SERVER_ERROR', '服务器开小差了，请稍后再试');
        return true;
      }
    },
  };
}
