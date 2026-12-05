// 输入校验（契约 §5 / §6.3）：长度按码点（code point）计算，枚举严格白名单。
import { SHAPES, COLORS, WISH_MAX_CODE_POINTS, NAME_MAX_CODE_POINTS } from './config.mjs';

/** 按 Unicode 码点计长度（"🌲" 记 1 个，而不是 2 个） */
export function codePointLength(text) {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

// 允许换行/制表，但拒绝其它 C0 控制字符与 DEL
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/** 把用户输入压成单行可展示文本：换行/制表 → 空格，压缩连续空格 */
function collapseWhitespace(text) {
  return text.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ');
}

/**
 * 校验 POST /api/wish 的请求体。
 * @param {Record<string, unknown>} body
 * @returns {{ok: true, value: {wish: string, name: string, shape: string, color: string}} | {ok: false, message: string}}
 */
export function validateCreateWish(body) {
  const wish = normalizeWish(body.wish);
  if (!wish.ok) return wish;
  const name = normalizeName(body.name);
  if (!name.ok) return name;
  const shape = normalizeEnum(body.shape, SHAPES, 'ball', '挂饰形状');
  if (!shape.ok) return shape;
  const color = normalizeEnum(body.color, COLORS, 'gold', '挂饰颜色');
  if (!color.ok) return color;
  return { ok: true, value: { wish: wish.value, name: name.value, shape: shape.value, color: color.value } };
}

/**
 * 校验 PATCH /api/wish/:id：任意子集，但至少一个字段。
 * @param {Record<string, unknown>} body
 */
export function validatePatchWish(body) {
  /** @type {Partial<{wish:string,name:string,shape:string,color:string}>} */
  const value = {};
  if (body.wish !== undefined) {
    const wish = normalizeWish(body.wish);
    if (!wish.ok) return wish;
    value.wish = wish.value;
  }
  if (body.name !== undefined) {
    const name = normalizeName(body.name);
    if (!name.ok) return name;
    value.name = name.value;
  }
  if (body.shape !== undefined) {
    const shape = normalizeEnum(body.shape, SHAPES, null, '挂饰形状');
    if (!shape.ok) return shape;
    value.shape = shape.value;
  }
  if (body.color !== undefined) {
    const color = normalizeEnum(body.color, COLORS, null, '挂饰颜色');
    if (!color.ok) return color;
    value.color = color.value;
  }
  if (Object.keys(value).length === 0) {
    return { ok: false, message: '没有可以更新的字段（wish/name/shape/color）' };
  }
  return { ok: true, value };
}

/** @param {unknown} value */
function normalizeWish(value) {
  if (typeof value !== 'string') return { ok: false, message: '愿望必须是一段文字' };
  const trimmed = collapseWhitespace(value.trim());
  if (trimmed === '') return { ok: false, message: '愿望不能为空' };
  if (CONTROL_CHARS.test(trimmed)) return { ok: false, message: '愿望里含有非法字符' };
  const length = codePointLength(trimmed);
  if (length > WISH_MAX_CODE_POINTS) {
    return { ok: false, message: `愿望最多 ${WISH_MAX_CODE_POINTS} 个字，当前 ${length} 个` };
  }
  return { ok: true, value: trimmed };
}

/** @param {unknown} value */
function normalizeName(value) {
  if (value === undefined || value === null) return { ok: true, value: '' };
  if (typeof value !== 'string') return { ok: false, message: '署名必须是一段文字' };
  const trimmed = collapseWhitespace(value.trim());
  if (CONTROL_CHARS.test(trimmed)) return { ok: false, message: '署名里含有非法字符' };
  const length = codePointLength(trimmed);
  if (length > NAME_MAX_CODE_POINTS) {
    return { ok: false, message: `署名最多 ${NAME_MAX_CODE_POINTS} 个字，当前 ${length} 个` };
  }
  return { ok: true, value: trimmed };
}

/**
 * @param {unknown} value
 * @param {readonly string[]} allowed
 * @param {string|null} fallback
 * @param {string} label
 */
function normalizeEnum(value, allowed, fallback, label) {
  if (value === undefined || value === null || value === '') {
    if (fallback !== null) return { ok: true, value: fallback };
    return { ok: false, message: `缺少${label}` };
  }
  if (typeof value !== 'string' || !allowed.includes(value)) {
    return { ok: false, message: `${label}只能是：${allowed.join(' / ')}` };
  }
  return { ok: true, value };
}

/** cid 形状（客户端 randomUUID 去横线 = 32 位；宽松接受 16–64 位 base64url 字符） */
export function isValidCid(cid) {
  return typeof cid === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(cid);
}

// ---- 管理端站点设置（名字 / 标题）-----------------------------------------

/** 站点标题覆盖的最大码点数 */
export const SITE_TITLE_MAX_CODE_POINTS = 30;

/**
 * 校验 POST /api/admin/site 的请求体（可只传其中一个字段）。
 * hostName / siteTitle 传空串 = 清除该覆盖，回落到默认/推导值。
 * @param {Record<string, unknown>} body
 */
export function validateSitePatch(body) {
  const hasHost = Object.prototype.hasOwnProperty.call(body, 'hostName');
  const hasTitle = Object.prototype.hasOwnProperty.call(body, 'siteTitle');
  if (!hasHost && !hasTitle) {
    return { ok: false, message: '没有可更新的字段（hostName / siteTitle）' };
  }
  /** @type {{hostName?: string, siteTitle?: string}} */
  const value = {};
  if (hasHost) {
    const host = normalizeHostName(body.hostName === null ? '' : body.hostName);
    if (!host.ok) return host;
    value.hostName = host.value;
  }
  if (hasTitle) {
    const title = normalizeSiteTitle(body.siteTitle === null ? '' : body.siteTitle);
    if (!title.ok) return title;
    value.siteTitle = title.value;
  }
  return { ok: true, value };
}

/** @param {unknown} value */
function normalizeHostName(value) {
  if (typeof value !== 'string') return { ok: false, message: '发起人名字必须是一段文字' };
  const trimmed = collapseWhitespace(value.trim());
  if (CONTROL_CHARS.test(trimmed)) return { ok: false, message: '名字里含有非法字符' };
  const length = codePointLength(trimmed);
  if (length > NAME_MAX_CODE_POINTS) {
    return { ok: false, message: `名字最多 ${NAME_MAX_CODE_POINTS} 个字，当前 ${length} 个` };
  }
  return { ok: true, value: trimmed };
}

/** @param {unknown} value */
function normalizeSiteTitle(value) {
  if (typeof value !== 'string') return { ok: false, message: '站点标题必须是一段文字' };
  const trimmed = collapseWhitespace(value.trim());
  if (CONTROL_CHARS.test(trimmed)) return { ok: false, message: '站点标题里含有非法字符' };
  const length = codePointLength(trimmed);
  if (length > SITE_TITLE_MAX_CODE_POINTS) {
    return { ok: false, message: `站点标题最多 ${SITE_TITLE_MAX_CODE_POINTS} 个字，当前 ${length} 个` };
  }
  return { ok: true, value: trimmed };
}
