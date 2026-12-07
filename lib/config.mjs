// 运行配置：所有可调项都来自环境变量，默认值即上线值（契约 MULTI-TREE.md）。
import { resolve } from 'node:path';

/** 挂饰形状（前后端必须一致） */
export const SHAPES = Object.freeze(['ball', 'star', 'bell', 'candy', 'snowflake']);
/** 挂饰颜色 */
export const COLORS = Object.freeze(['gold', 'ice', 'pearl', 'rose', 'pine', 'crimson']);
/** 每棵树的背景（前端换肤用；建树时可选，默认 galaxy） */
export const BACKGROUNDS = Object.freeze(['galaxy', 'fireplace', 'forest', 'lake']);
export const DEFAULT_BACKGROUND = 'galaxy';

export const DEFAULT_START_AT = '2026-12-05T00:00:00+08:00';
export const DEFAULT_LIGHT_AT = '2026-12-24T20:00:00+08:00';
/** 管理页 / 空站点兜底标题（v2 每棵树有自己的标题） */
export const DEFAULT_SITE_TITLE = '平安夜 · 祝福树';
export const DEFAULT_SECRET = 'tree-dev-secret-change-me';

/** 每棵树总槽位上限：slot 0..998 */
export const MAX_SLOTS = 999;
/** 每棵树每人（cid）最多 1 条祝福 */
export const MAX_WISHES_PER_TREE_PER_CID = 1;
/** 每人（cid）最多 1 棵树 */
export const MAX_TREES_PER_CID = 1;
/** 每个 IP 每小时最多创建 5 棵树（可测覆盖） */
export const MAX_TREES_PER_IP_HOUR = 5;
/** 祝福正文最大码点数 */
export const WISH_MAX_CODE_POINTS = 60;
/** 署名 / 树名最大码点数 */
export const NAME_MAX_CODE_POINTS = 12;
/** 请求体上限 8KB */
export const BODY_LIMIT_BYTES = 8 * 1024;
/** 频率限制窗口：1 小时 */
export const RATE_WINDOW_MS = 60 * 60 * 1000;
/** 每 IP 每小时写操作上限 */
export const RATE_LIMIT_PER_HOUR = 20;
/** 每日备份保留天数 */
export const BACKUP_KEEP_DAYS = 7;

/** 解析时间环境变量：ISO 字符串或毫秒时间戳 */
export function parseInstant(name, raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const text = String(raw).trim();
  if (/^-?\d+$/.test(text)) {
    const value = Number(text);
    if (Number.isFinite(value)) return value;
  }
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) {
    throw new Error(`环境变量 ${name} 不是合法时间（支持 ISO 8601 或毫秒时间戳）：${text}`);
  }
  return ms;
}

function parseInteger(name, raw, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const value = Number(String(raw).trim());
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`环境变量 ${name} 必须是 ${min}..${max} 之间的整数：${raw}`);
  }
  return value;
}

function parseBoolean(raw, fallback) {
  if (raw === undefined || raw === null) return fallback;
  const text = String(raw).trim().toLowerCase();
  if (text === '') return fallback;
  return text === '1' || text === 'true' || text === 'yes' || text === 'on';
}

/**
 * 读取环境变量并生成不可变配置对象。
 * @param {NodeJS.ProcessEnv} [env]
 * @param {{cwd?: string}} [options]
 */
export function loadConfig(env = process.env, { cwd = process.cwd() } = {}) {
  const warnings = [];
  const startAt = parseInstant('START_AT', env.START_AT, Date.parse(DEFAULT_START_AT));
  const lightAt = parseInstant('LIGHT_AT', env.LIGHT_AT, Date.parse(DEFAULT_LIGHT_AT));
  if (!(lightAt > startAt)) {
    warnings.push(`LIGHT_AT 不晚于 START_AT，growth 会接近 1（仅影响展示）`);
  }

  const nowOverrideRaw = env.NOW_OVERRIDE;
  const nowOverride = nowOverrideRaw && String(nowOverrideRaw).trim() !== ''
    ? parseInstant('NOW_OVERRIDE', nowOverrideRaw, null)
    : null;
  if (nowOverride !== null) warnings.push(`已启用 NOW_OVERRIDE，服务器时间被固定为 ${new Date(nowOverride).toISOString()}（仅 QA 用）`);

  const dataFile = env.DATA_FILE && String(env.DATA_FILE).trim() !== ''
    ? resolve(cwd, String(env.DATA_FILE).trim())
    : env.DATA_DIR && String(env.DATA_DIR).trim() !== ''
      ? resolve(cwd, String(env.DATA_DIR).trim(), 'wishes.json')
      : resolve(cwd, '.data', 'wishes.json');

  const secret = env.SECRET && String(env.SECRET).trim() !== '' ? String(env.SECRET) : DEFAULT_SECRET;
  if (secret === DEFAULT_SECRET) warnings.push('未设置 SECRET，正在使用开发默认密钥；正式部署请设置 SECRET');

  const adminKey = env.ADMIN_KEY ? String(env.ADMIN_KEY).trim() : '';
  const siteTitle = env.SITE_TITLE ? String(env.SITE_TITLE).trim() || DEFAULT_SITE_TITLE : DEFAULT_SITE_TITLE;

  // 可选 Upstash Redis REST 存储：两个变量必须成对出现
  const upstashUrl = env.UPSTASH_REDIS_REST_URL ? String(env.UPSTASH_REDIS_REST_URL).trim() : '';
  const upstashToken = env.UPSTASH_REDIS_REST_TOKEN ? String(env.UPSTASH_REDIS_REST_TOKEN).trim() : '';
  if (Boolean(upstashUrl) !== Boolean(upstashToken)) {
    throw new Error('UPSTASH_REDIS_REST_URL 与 UPSTASH_REDIS_REST_TOKEN 必须一起设置（或都不设置，使用本地 JSON）');
  }
  if (upstashUrl && !/^https?:\/\//.test(upstashUrl)) {
    throw new Error(`UPSTASH_REDIS_REST_URL 必须是 http(s) 地址：${upstashUrl}`);
  }
  const storage = upstashUrl ? 'upstash' : 'file';
  const upstashKey = env.UPSTASH_STATE_KEY && String(env.UPSTASH_STATE_KEY).trim() !== ''
    ? String(env.UPSTASH_STATE_KEY).trim()
    : 'tree:state:v1';
  if (storage === 'upstash') {
    warnings.push(`已启用 Upstash Redis 存储（key=${upstashKey}），本地 JSON 文件不再使用`);
  }

  return Object.freeze({
    port: parseInteger('PORT', env.PORT, 8787, { min: 0, max: 65535 }),
    bindHost: env.BIND_HOST && String(env.BIND_HOST).trim() !== '' ? String(env.BIND_HOST).trim() : '0.0.0.0',
    startAt,
    lightAt,
    nowOverride,
    siteTitle,
    secret,
    adminKey,
    allowAfterLight: parseBoolean(env.ALLOW_AFTER_LIGHT, false),
    dataFile,
    storage,
    upstashUrl,
    upstashToken,
    upstashKey,
    staticDir: resolve(cwd, env.PUBLIC_DIR && String(env.PUBLIC_DIR).trim() !== '' ? String(env.PUBLIC_DIR).trim() : 'public'),
    backupDaily: parseBoolean(env.BACKUP_DAILY, true),
    backupKeepDays: parseInteger('BACKUP_KEEP_DAYS', env.BACKUP_KEEP_DAYS, BACKUP_KEEP_DAYS, { min: 1, max: 3650 }),
    rateLimitPerHour: parseInteger('RATE_LIMIT_PER_HOUR', env.RATE_LIMIT_PER_HOUR, RATE_LIMIT_PER_HOUR, { min: 1, max: 1000000 }),
    maxTreesPerIpHour: parseInteger('MAX_TREES_PER_IP_HOUR', env.MAX_TREES_PER_IP_HOUR, MAX_TREES_PER_IP_HOUR, { min: 1, max: 1000000 }),
    maxSlots: parseInteger('MAX_SLOTS', env.MAX_SLOTS, MAX_SLOTS, { min: 1, max: 1000000 }),
    maxWishesPerTreePerCid: MAX_WISHES_PER_TREE_PER_CID,
    bodyLimitBytes: BODY_LIMIT_BYTES,
    // 'auto'：仅当直连对端是回环/内网地址时才信任 X-Forwarded-For
    trustProxy: env.TRUST_PROXY && String(env.TRUST_PROXY).trim() !== '' ? String(env.TRUST_PROXY).trim() : 'auto',
    warnings,
  });
}
