// HTTP 基础设施：统一响应头 / JSON 收发 / body 上限 / 客户端 IP / 静态文件服务（契约 §6 / §6.7）。
import { readFile, stat } from 'node:fs/promises';
import { join, resolve, extname, sep } from 'node:path';
import { badInput } from './errors.mjs';

/** 契约 §6.7 指定的 CSP */
export const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'";

/** 所有响应共用的安全头 + 禁止缓存（契约 §6） */
export function baseHeaders() {
  return {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Content-Security-Policy': CSP,
  };
}

/** @param {import('node:http').ServerResponse} res */
export function writeHead(res, status, extra = {}) {
  const headers = { ...baseHeaders(), ...extra };
  res.writeHead(status, headers);
}

/** 发送 JSON（契约：UTF-8、no-store） */
export function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  writeHead(res, status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    Vary: 'Authorization',
    ...extraHeaders,
  });
  res.end(body);
}

/** 统一错误结构 {"error":{"code","message"}}（契约 §6） */
export function sendError(res, status, code, message, extraHeaders = {}) {
  sendJson(res, status, { error: { code, message } }, extraHeaders);
}

/** 发送纯文本 */
export function sendText(res, status, text, extraHeaders = {}) {
  const body = String(text);
  writeHead(res, status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

/**
 * 读取原始 body 文本，上限 8KB（契约 §6.7）。
 * @param {import('node:http').IncomingMessage} req
 * @param {number} limit
 * @returns {Promise<string>}
 */
export function readRawBody(req, limit) {
  return new Promise((resolvePromise, rejectPromise) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      rejectPromise(badInput(`请求体过大（上限 ${limit} 字节）`));
      req.resume();
      return;
    }
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      rejectPromise(error);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        fail(badInput(`请求体过大（上限 ${limit} 字节）`));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolvePromise(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', () => fail(badInput('读取请求体失败')));
  });
}

/**
 * 读取并解析 JSON body，上限 8KB（契约 §6.7）。
 * @param {import('node:http').IncomingMessage} req
 * @param {number} limit
 * @returns {Promise<Record<string, unknown>>}
 */
export async function readJsonBody(req, limit) {
  const raw = (await readRawBody(req, limit)).trim();
  if (raw === '') return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw badInput('请求体不是合法 JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw badInput('请求体必须是 JSON 对象');
  }
  return parsed;
}

/**
 * 按 Content-Type 解析管理端的设置请求：支持 JSON 与 HTML 表单（application/x-www-form-urlencoded）。
 * @param {import('node:http').IncomingMessage} req
 * @param {number} limit
 * @returns {Promise<{body: Record<string, unknown>, isForm: boolean}>}
 */
export async function readSettingsBody(req, limit) {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  const raw = (await readRawBody(req, limit)).trim();
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const entries = Object.fromEntries(new URLSearchParams(raw));
    return { body: entries, isForm: true };
  }
  if (contentType.includes('application/json') || raw.startsWith('{')) {
    if (raw === '') return { body: {}, isForm: false };
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw badInput('请求体不是合法 JSON');
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw badInput('请求体必须是 JSON 对象');
    }
    return { body: parsed, isForm: false };
  }
  if (raw === '') return { body: {}, isForm: true };
  throw badInput('不支持的请求体格式（用 JSON 或 HTML 表单提交）');
}


function normalizeIp(value) {
  const text = String(value || '').trim();
  if (text.startsWith('::ffff:')) return text.slice('::ffff:'.length);
  return text;
}

/** 回环 / 私有地址（含容器内网段） */
export function isPrivateIp(ip) {
  const text = normalizeIp(ip);
  if (!text) return false;
  if (text === '::1' || text === '::') return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(text)) return true; // fc00::/7 ULA
  if (/^fe[89ab][0-9a-f]:/i.test(text)) return true; // fe80::/10 link-local
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (!v4) return false;
  const [a, b] = [Number(v4[1]), Number(v4[2])];
  if (a === 127 || a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

/**
 * 客户端 IP：默认只在直连对端可信（回环/内网）时才采信 X-Forwarded-For，
 * 这样本机 QA、同机反向代理、容器内平台代理都能拿到真实 IP，而公网直连无法伪造。
 * TRUST_PROXY=1 强制信任 / TRUST_PROXY=0 完全不信任。
 * @param {import('node:http').IncomingMessage} req
 * @param {{trustProxy?: string}} config
 */
export function clientIp(req, config = {}) {
  const peer = normalizeIp(req.socket && req.socket.remoteAddress) || 'unknown';
  const mode = config.trustProxy === undefined ? 'auto' : String(config.trustProxy);
  const trust = mode === '1' || mode === 'true'
    ? true
    : mode === '0' || mode === 'false'
      ? false
      : isPrivateIp(peer);
  if (trust) {
    const header = req.headers['x-forwarded-for'];
    const raw = Array.isArray(header) ? header[0] : header;
    if (typeof raw === 'string' && raw.trim() !== '') {
      const first = normalizeIp(raw.split(',')[0]);
      if (/^[0-9a-fA-F:.]{2,45}$/.test(first)) return first;
    }
  }
  return peer;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

export function mimeFor(file) {
  return MIME_TYPES[extname(file).toLowerCase()] || 'application/octet-stream';
}

function isInside(root, target) {
  const normalizedRoot = resolve(root);
  return target === normalizedRoot || target.startsWith(normalizedRoot.endsWith(sep) ? normalizedRoot : normalizedRoot + sep);
}

async function statFile(file) {
  try {
    const info = await stat(file);
    return info.isFile() ? info : null;
  } catch {
    return null;
  }
}

/**
 * 静态文件服务（契约 §6.7）：
 * - 根目录下的真实文件按扩展名给 MIME
 * - 未知路径回退 index.html（仅非 /api，由调用方保证）
 * - 防目录穿越
 * @param {{root: string}} options
 */
export function createStaticHandler({ root }) {
  const indexFile = join(root, 'index.html');
  return async function serveStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendText(res, 405, 'Method Not Allowed');
      return true;
    }
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      sendText(res, 400, 'Bad Request');
      return true;
    }
    if (pathname.includes('\u0000')) {
      sendText(res, 400, 'Bad Request');
      return true;
    }

    const target = resolve(root, pathname.replace(/^\/+/, '') || 'index.html');
    if (!isInside(root, target)) {
      sendText(res, 404, 'Not Found');
      return true;
    }

    let file = target;
    let info = await statFile(file);
    if (!info && !extname(file)) {
      // /foo 这类无扩展名路径尝试 /foo/index.html
      const indexInDir = join(file, 'index.html');
      if (isInside(root, indexInDir)) {
        info = await statFile(indexInDir);
        if (info) file = indexInDir;
      }
    }
    if (!info) {
      const fallback = await statFile(indexFile);
      if (!fallback) {
        sendText(res, 404, 'Not Found');
        return true;
      }
      file = indexFile;
      info = fallback;
    }

    let data;
    try {
      data = await readFile(file);
    } catch {
      sendText(res, 500, 'Internal Server Error');
      return true;
    }
    writeHead(res, 200, {
      'Content-Type': mimeFor(file),
      'Content-Length': data.length,
    });
    res.end(req.method === 'HEAD' ? undefined : data);
    return true;
  };
}
