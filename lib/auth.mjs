// 身份与密钥工具（契约 §6.1）：
// token 不是纯 HMAC 密文，而是 base64url(cid) + "." + base64url(HMAC-SHA256(cid, SECRET))。
// 这样服务端可以「从 token 反查 cid」且无状态、重启不失效；cid 本身不上隐私。
// 同时提供恒定时间比较，避免密钥/签名被计时攻击。
import { createHmac, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { isValidCid } from './validate.mjs';

/** @param {string} cid @param {string} secret */
export function signToken(cid, secret) {
  const payload = Buffer.from(cid, 'utf8').toString('base64url');
  const signature = createHmac('sha256', secret).update(cid, 'utf8').digest('base64url');
  return `${payload}.${signature}`;
}

/**
 * 校验 token 并返回 cid；无效返回 null。
 * @param {string} token
 * @param {string} secret
 * @returns {string|null}
 */
export function verifyToken(token, secret) {
  if (typeof token !== 'string' || token.length < 4 || token.length > 512) return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return null;
  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (!payload || !signature) return null;

  let cid;
  try {
    cid = Buffer.from(payload, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  if (!isValidCid(cid)) return null;
  // 拒绝非规范 base64url（例如多余的填充/别名编码）
  if (Buffer.from(cid, 'utf8').toString('base64url') !== payload) return null;

  const expected = createHmac('sha256', secret).update(cid, 'utf8').digest();
  let given;
  try {
    given = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (given.length !== expected.length) return null;
  if (!timingSafeEqual(given, expected)) return null;
  return cid;
}

/** 生成新的 cid：32 位十六进制（等价 randomUUID 去横线） */
export function createCid() {
  return randomBytes(16).toString('hex');
}

/** 恒定时间字符串比较（先各自 SHA-256，长度也不泄漏） */
export function safeEqualString(a, b) {
  const left = createHash('sha256').update(String(a), 'utf8').digest();
  const right = createHash('sha256').update(String(b), 'utf8').digest();
  return timingSafeEqual(left, right);
}
