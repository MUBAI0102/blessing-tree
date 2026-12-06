// HTTP API 路由（契约 §6）。所有 /api/* 与 /admin 的入口都在这里。
// 产品硬规则：点亮前 /api/state 只返回裸挂饰 + 本人的 mine，绝不下发他人 wish/name。
import { RATE_WINDOW_MS } from './config.mjs';
import { signToken, verifyToken, createCid, safeEqualString } from './auth.mjs';
import { clientIp, readJsonBody, readSettingsBody, sendJson, sendError, sendText, writeHead } from './http.mjs';
import { serializeBare, serializeFull } from './serialize.mjs';
import { validateCreateWish, validatePatchWish, validateSitePatch, isValidCid } from './validate.mjs';
import { HttpError, badInput, unauthorized, locked, notFound } from './errors.mjs';
import { renderAdminPage, renderAdminError } from './render.mjs';
import { createRateLimiter } from './ratelimit.mjs';

const BEARER_RE = /^Bearer\s+(\S+)$/i;
const WISH_ITEM_RE = /^\/api\/wish\/([^/]+)$/;
const ADMIN_WISH_ITEM_RE = /^\/api\/admin\/wish\/([^/]+)$/;

function rateLimited(retryAfter) {
  return new HttpError(429, 'RATE_LIMITED', '操作太频繁了，请稍后再试', {
    headers: { 'Retry-After': String(Math.max(1, retryAfter | 0)) },
  });
}

/** 从请求里取 token（Authorization: Bearer），不信任任何自报 cid */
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

  /** 必须有合法 token，返回 cid（契约 §6.1：服务端从 token 反查 cid） */
  function requireCid(req) {
    const token = bearerToken(req);
    if (!token) throw unauthorized('需要身份凭证，请先调用 /api/session');
    const cid = verifyToken(token, config.secret);
    if (!cid) throw unauthorized('身份凭证无效，请重新获取');
    return cid;
  }

  /** 可选身份：token 缺失或无效都按匿名处理（GET /api/state 允许匿名） */
  function optionalCid(req) {
    const token = bearerToken(req);
    if (!token) return null;
    return verifyToken(token, config.secret);
  }

  /** 频率闸门：只拦「即将成功写入」的请求，返回 IP 供成功后计数 */
  function guardRate(req) {
    const ip = clientIp(req, config);
    const quota = limiter.check(ip);
    if (!quota.ok) throw rateLimited(quota.retryAfter);
    return ip;
  }

  function markRate(ip) {
    limiter.hit(ip);
  }

  /**
   * 生效的站点署名：
   * 1) 管理页显式设置了 siteTitle → 用它；
   * 2) 管理页设置了非空 hostName → 「<名字>的圣诞树」；
   * 3) 否则用环境变量 SITE_TITLE（默认「平安夜 · 祝福树」）。
   * hostName：管理页覆盖（含显式清空）优先，其次环境变量 HOST_NAME，永远是 string。
   */
  function effectiveSite() {
    const overrides = store.siteOverrides();
    const hostName = overrides.hostName !== null ? overrides.hostName : config.hostName;
    let title = config.siteTitle;
    if (overrides.siteTitle !== null && overrides.siteTitle !== '') {
      title = overrides.siteTitle;
    } else if (overrides.hostName !== null && overrides.hostName !== '') {
      title = `${overrides.hostName}的圣诞树`;
    }
    return { title, hostName };
  }

  function statePayload(cid) {
    const now = clock.now();
    const phase = clock.phaseOf(now);
    const lit = phase === 'lit';
    const all = store.all();
    const site = effectiveSite();
    return {
      site: {
        title: site.title,
        hostName: site.hostName,
        startAt: config.startAt,
        lightAt: config.lightAt,
      },
      now,
      phase,
      growth: clock.growthOf(now),
      total: all.length,
      witnessed: store.witnessedCount(),
      // 点亮前：只有外形与位置；点亮后：与 wishes 内容一致（契约 §6.2）
      ornaments: all.map(lit ? serializeFull : serializeBare),
      mine: cid ? store.mine(cid).map(serializeFull) : [],
      wishes: lit ? all.map(serializeFull) : null,
    };
  }

  /** POST /api/session（契约 §6.1） */
  async function handleSession(req, res) {
    const body = await readJsonBody(req, config.bodyLimitBytes);
    const requested = typeof body.cid === 'string' && isValidCid(body.cid.trim()) ? body.cid.trim() : null;
    const cid = requested || createCid();
    sendJson(res, 200, { cid, token: signToken(cid, config.secret), now: clock.now() });
  }

  /** GET /api/state（契约 §6.2） */
  async function handleState(req, res) {
    await store.refresh();
    sendJson(res, 200, statePayload(optionalCid(req)));
  }

  /** POST /api/wish（契约 §6.3） */
  async function handleCreateWish(req, res) {
    const cid = requireCid(req);
    const now = clock.now();
    if (clock.phaseOf(now) === 'lit' && !config.allowAfterLight) {
      req.resume();
      throw locked();
    }
    const body = await readJsonBody(req, config.bodyLimitBytes);
    const validated = validateCreateWish(body);
    if (!validated.ok) throw badInput(validated.message);
    const ip = guardRate(req);
    const record = await store.add({ cid, ...validated.value, at: now });
    markRate(ip);
    const finishedAt = clock.now();
    sendJson(res, 201, {
      ok: true,
      total: store.size,
      mineCount: store.countForCid(cid),
      phase: clock.phaseOf(finishedAt),
      now: finishedAt,
      ornament: serializeFull(record),
    });
  }

  /** PATCH /api/wish/:id（契约 §6.4） */
  async function handlePatchWish(req, res, rawId) {
    const cid = requireCid(req);
    if (clock.phaseOf(clock.now()) === 'lit') {
      req.resume();
      throw locked();
    }
    const body = await readJsonBody(req, config.bodyLimitBytes);
    const validated = validatePatchWish(body);
    if (!validated.ok) throw badInput(validated.message);
    const ip = guardRate(req);
    const record = await store.patch(rawId, cid, validated.value);
    markRate(ip);
    sendJson(res, 200, { ok: true, now: clock.now(), ornament: serializeFull(record) });
  }

  /** DELETE /api/wish/:id（契约 §6.4） */
  async function handleDeleteWish(req, res, rawId) {
    const cid = requireCid(req);
    if (clock.phaseOf(clock.now()) === 'lit') {
      req.resume();
      throw locked();
    }
    const ip = guardRate(req);
    const total = await store.remove(rawId, cid);
    markRate(ip);
    sendJson(res, 200, { ok: true, total, now: clock.now() });
  }

  /** POST /api/witness（契约 §6.5） */
  async function handleWitness(req, res) {
    const cid = requireCid(req);
    const now = clock.now();
    if (clock.phaseOf(now) !== 'lit') throw locked('还没有点亮，等灯亮起来再来');
    const result = await store.addWitness(cid, now);
    sendJson(res, 200, { ordinal: result.ordinal, witnessed: result.witnessed, now: clock.now() });
  }

  /** 管理接口鉴权（契约 §6.6）：未配置 ADMIN_KEY 一律 404，密钥错误 401 */
  function requireAdmin(req, url) {
    if (!config.adminKey) throw notFound('管理接口未启用');
    const header = req.headers['x-admin-key'];
    const fromHeader = Array.isArray(header) ? header[0] : header;
    const provided = url.searchParams.get('key') || (typeof fromHeader === 'string' ? fromHeader : '');
    if (!provided || !safeEqualString(provided, config.adminKey)) {
      throw unauthorized('管理密钥不正确');
    }
  }

  async function adminWishes(req, res, url) {
    requireAdmin(req, url);
    await store.refresh();
    const now = clock.now();
    const wishes = store.all().map(serializeFull);
    sendJson(res, 200, {
      ok: true,
      phase: clock.phaseOf(now),
      now,
      total: wishes.length,
      witnessed: store.witnessedCount(),
      wishes,
    });
  }

  async function adminDeleteWish(req, res, url, rawId) {
    requireAdmin(req, url);
    const total = await store.removeAny(rawId);
    sendJson(res, 200, { ok: true, total, now: clock.now() });
  }

  /**
   * POST /api/admin/site?key=：设置发起人名字（以及可选的自定义站点标题）。
   * - JSON 请求：返回 { ok, now, site:{title, hostName, ...} }
   * - HTML 表单（admin 页面）：303 跳回 /admin?key=…&saved=1，纯服务端渲染提示，不使用内联 JS
   */
  async function adminSite(req, res, url) {
    requireAdmin(req, url);
    const { body, isForm } = await readSettingsBody(req, config.bodyLimitBytes);
    const validated = validateSitePatch(body);
    if (!validated.ok) throw badInput(validated.message);
    await store.setSite(validated.value);
    const site = effectiveSite();
    if (isForm) {
      const location = `/admin?key=${encodeURIComponent(config.adminKey)}&saved=1`;
      writeHead(res, 303, { Location: location, 'Content-Length': 0 });
      res.end();
      return;
    }
    sendJson(res, 200, {
      ok: true,
      now: clock.now(),
      site: { title: site.title, hostName: site.hostName, startAt: config.startAt, lightAt: config.lightAt },
    });
  }

  /** /admin 极简页面（契约 §6.6） */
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
    sendHtml(200, renderAdminPage({
      config,
      clock,
      store,
      site: effectiveSite(),
      saved: url.searchParams.get('saved') === '1',
    }));
  }

  async function routeApi(req, res, url) {
    const { method } = req;
    const pathname = url.pathname;

    if (pathname === '/api/health') {
      if (method !== 'GET') throw notFound('接口不存在');
      await store.refresh();
      const now = clock.now();
      sendJson(res, 200, { ok: true, phase: clock.phaseOf(now), now, total: store.size });
      return;
    }

    if (pathname === '/api/state') {
      if (method !== 'GET') throw notFound('接口不存在');
      await handleState(req, res);
      return;
    }

    if (pathname === '/api/session') {
      if (method !== 'POST') throw notFound('接口不存在');
      await handleSession(req, res);
      return;
    }

    if (pathname === '/api/wish') {
      if (method !== 'POST') throw notFound('接口不存在');
      await handleCreateWish(req, res);
      return;
    }

    const wishMatch = WISH_ITEM_RE.exec(pathname);
    if (wishMatch) {
      const id = decodeId(wishMatch[1]);
      if (method === 'PATCH') {
        await handlePatchWish(req, res, id);
        return;
      }
      if (method === 'DELETE') {
        await handleDeleteWish(req, res, id);
        return;
      }
      throw notFound('接口不存在');
    }

    if (pathname === '/api/witness') {
      if (method !== 'POST') throw notFound('接口不存在');
      await handleWitness(req, res);
      return;
    }

    if (pathname === '/api/admin/site') {
      if (method !== 'POST') throw notFound('接口不存在');
      await adminSite(req, res, url);
      return;
    }

    if (pathname === '/api/admin/wishes') {
      if (method !== 'GET') throw notFound('接口不存在');
      await adminWishes(req, res, url);
      return;
    }

    const adminWishMatch = ADMIN_WISH_ITEM_RE.exec(pathname);
    if (adminWishMatch) {
      if (method !== 'DELETE' && method !== 'POST') throw notFound('接口不存在');
      const id = decodeId(adminWishMatch[1]);
      await adminDeleteWish(req, res, url, id);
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
     * @param {import('node:http').IncomingMessage} req
     * @param {import('node:http').ServerResponse} res
     * @param {URL} url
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
        // 出错时把没读完的请求体排掉，保持 keep-alive 干净
        if (!req.readableEnded) req.resume();
        if (res.headersSent) {
          res.end();
          return true;
        }
        if (error instanceof HttpError) {
          sendError(res, error.status, error.code, error.message, error.headers);
          return true;
        }
        log(`[500] ${req.method} ${url.pathname} ${error && error.stack ? error.stack : error}`);
        sendError(res, 500, 'SERVER_ERROR', '服务器开小差了，请稍后再试');
        return true;
      }
    },
  };
}
