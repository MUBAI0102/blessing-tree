// 数据状态 v2（docs/MULTI-TREE.md §4）：{ version: 2, trees: { [id]: tree } }。
// 启动时兼容旧 v1 单树数据：自动迁移成 id = "legacy" 的一棵树，旧祝福全部迁入。
// 存储无关，file / upstash 后端共用同一份快照。
import { SHAPES, COLORS, BACKGROUNDS, DEFAULT_BACKGROUND } from './config.mjs';

const TREE_ID_RE = /^[a-z0-9]{3,16}$/;
const WISH_ID_RE = /^o_[0-9a-z]{1,16}$/;
const CID_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** 空状态 */
export function emptyState() {
  return { version: 2, trees: {} };
}

/** 由名字推导树标题 */
export function treeTitle(hostName) {
  const name = typeof hostName === 'string' ? hostName.trim() : '';
  return name ? `${name}的圣诞树` : '我的圣诞树';
}

function isValidCid(cid) {
  return typeof cid === 'string' && CID_RE.test(cid);
}

/**
 * 规范化单条祝福；不合法返回 null。
 * @param {unknown} item
 */
function normalizeWish(item) {
  if (!item || typeof item !== 'object') return null;
  const slotOk = Number.isInteger(item.slot) && item.slot >= 0 && item.slot < 1000000;
  const idOk = typeof item.id === 'string' && WISH_ID_RE.test(item.id);
  const shapeOk = SHAPES.includes(item.shape);
  const colorOk = COLORS.includes(item.color);
  if (!slotOk || !idOk || !shapeOk || !colorOk) return null;
  return {
    id: item.id,
    slot: item.slot,
    shape: item.shape,
    color: item.color,
    wish: typeof item.wish === 'string' ? item.wish : '',
    name: typeof item.name === 'string' ? item.name : '',
    cid: isValidCid(item.cid) ? item.cid : '',
    at: Number.isFinite(item.at) ? item.at : Date.now(),
  };
}

/** 把一棵树的 wishes 排序、去重并算好 nextSlot */
function normalizeTree(rawId, raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = String(rawId);
  if (!TREE_ID_RE.test(id)) return null;
  const hostName = typeof raw.hostName === 'string' ? raw.hostName.trim().slice(0, 12) : '';
  const title = typeof raw.title === 'string' && raw.title.trim() !== '' ? raw.title.trim() : treeTitle(hostName);
  const wishes = [];
  const seenIds = new Set();
  const seenSlots = new Set();
  let dropped = 0;
  for (const item of Array.isArray(raw.wishes) ? raw.wishes : []) {
    const wish = normalizeWish(item);
    if (!wish || seenIds.has(wish.id) || seenSlots.has(wish.slot)) {
      dropped += 1;
      continue;
    }
    seenIds.add(wish.id);
    seenSlots.add(wish.slot);
    wishes.push(wish);
  }
  wishes.sort((a, b) => a.slot - b.slot);
  const maxSlot = wishes.reduce((max, item) => Math.max(max, item.slot), -1);
  const declaredNext = Number.isInteger(raw.nextSlot) && raw.nextSlot >= 0 ? raw.nextSlot : 0;
  const witnessCids = [];
  const seenWitness = new Set();
  for (const cid of Array.isArray(raw.witnessCids) ? raw.witnessCids : []) {
    if (!isValidCid(cid) || seenWitness.has(cid)) continue;
    seenWitness.add(cid);
    witnessCids.push(cid);
  }
  return {
    dropped,
    tree: {
      id,
      hostName,
      title,
      // 旧数据没有 background → 默认 galaxy
      background: BACKGROUNDS.includes(raw.background) ? raw.background : DEFAULT_BACKGROUND,
      createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
      creatorCid: isValidCid(raw.creatorCid) ? raw.creatorCid : '',
      witnessCids,
      nextSlot: Math.max(declaredNext, maxSlot + 1),
      wishes,
    },
  };
}

/**
 * @param {unknown} raw
 * @returns {{state: ReturnType<typeof emptyState>, dropped: number, migrated: boolean}}
 */
export function normalizeState(raw) {
  if (raw === null || raw === undefined) return { state: emptyState(), dropped: 0, migrated: false };
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('顶层不是对象');

  // v2：有 trees 对象
  if (raw.trees && typeof raw.trees === 'object' && !Array.isArray(raw.trees)) {
    const state = emptyState();
    let dropped = 0;
    for (const [key, rawTree] of Object.entries(raw.trees)) {
      const normalized = normalizeTree(key, rawTree);
      if (!normalized) {
        dropped += 1;
        continue;
      }
      dropped += normalized.dropped;
      state.trees[normalized.tree.id] = normalized.tree;
    }
    return { state, dropped, migrated: false };
  }

  // v1：单树数据（可能叫 ornaments 或 wishes），没有 trees
  if (Array.isArray(raw.ornaments) || Array.isArray(raw.wishes)) {
    return migrateV1(raw);
  }

  throw new Error('缺少 trees 数据');
}

/** 旧 v1 数据 → legacy 树 */
function migrateV1(raw) {
  const list = Array.isArray(raw.ornaments) ? raw.ornaments : raw.wishes;
  const state = emptyState();
  const wishes = [];
  const seenIds = new Set();
  const seenSlots = new Set();
  let dropped = 0;
  for (const item of list) {
    const wish = normalizeWish(item);
    if (!wish || seenIds.has(wish.id) || seenSlots.has(wish.slot)) {
      dropped += 1;
      continue;
    }
    seenIds.add(wish.id);
    seenSlots.add(wish.slot);
    wishes.push(wish);
  }
  wishes.sort((a, b) => a.slot - b.slot);
  const maxSlot = wishes.reduce((max, item) => Math.max(max, item.slot), -1);
  const declaredNext = Number.isInteger(raw.nextSlot) && raw.nextSlot >= 0 ? raw.nextSlot : 0;

  const oldHostName = raw.site && typeof raw.site === 'object' && typeof raw.site.hostName === 'string'
    ? raw.site.hostName.trim().slice(0, 12)
    : '';
  const hostName = oldHostName || '老朋友';
  const witnessCids = [];
  const seenWitness = new Set();
  for (const item of Array.isArray(raw.witnesses) ? raw.witnesses : []) {
    const cid = item && typeof item === 'object' ? item.cid : null;
    if (!isValidCid(cid) || seenWitness.has(cid)) continue;
    seenWitness.add(cid);
    witnessCids.push(cid);
  }
  const createdAt = Number.isFinite(raw.createdAt)
    ? raw.createdAt
    : wishes.reduce((min, item) => (min === null || item.at < min ? item.at : min), null) ?? Date.now();

  state.trees.legacy = {
    id: 'legacy',
    hostName,
    title: treeTitle(hostName),
    background: DEFAULT_BACKGROUND, // 旧数据没有背景 → 迁移后默认 galaxy
    createdAt,
    creatorCid: '', // 老版本没有树主 → 视为无主，不能改名
    witnessCids,
    nextSlot: Math.max(declaredNext, maxSlot + 1),
    wishes,
  };
  return { state, dropped, migrated: true };
}
