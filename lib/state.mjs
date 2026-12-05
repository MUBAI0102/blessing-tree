// 数据状态结构：规范化磁盘/Redis 里的 JSON，保证任何情况下都能安全启动。
// 存储无关，供 file / upstash 两种后端共用。
import { SHAPES, COLORS } from './config.mjs';

/** 空数据 */
export function emptyState() {
  return {
    version: 1,
    nextSlot: 0,
    ornaments: [],
    witnesses: [],
    // 站点署名覆盖（管理页设置）；null 表示「未设置」，空串表示「显式清空」
    site: { hostName: null, siteTitle: null },
  };
}

export function isValidOrnamentId(id) {
  return typeof id === 'string' && /^o_[0-9a-z]{1,16}$/.test(id);
}

/**
 * 把外部数据规范化为内部状态；顶层结构明显不对时抛错，单条脏记录直接丢弃。
 * @param {unknown} raw
 * @returns {{state: ReturnType<typeof emptyState>, dropped: number}}
 */
export function normalizeState(raw) {
  const state = emptyState();
  if (raw === null || raw === undefined) return { state, dropped: 0 };
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('顶层不是对象');

  const list = Array.isArray(raw.ornaments)
    ? raw.ornaments
    : Array.isArray(raw.wishes)
      ? raw.wishes
      : null;
  if (!list) throw new Error('缺少 ornaments 数组');

  const seenIds = new Set();
  const seenSlots = new Set();
  let dropped = 0;

  for (const item of list) {
    if (!item || typeof item !== 'object') {
      dropped += 1;
      continue;
    }
    const slotOk = Number.isInteger(item.slot) && item.slot >= 0 && item.slot < 1000000;
    const idOk = isValidOrnamentId(item.id);
    const shapeOk = SHAPES.includes(item.shape);
    const colorOk = COLORS.includes(item.color);
    if (!slotOk || !idOk || !shapeOk || !colorOk || seenIds.has(item.id) || seenSlots.has(item.slot)) {
      dropped += 1;
      continue;
    }
    seenIds.add(item.id);
    seenSlots.add(item.slot);
    state.ornaments.push({
      id: item.id,
      slot: item.slot,
      shape: item.shape,
      color: item.color,
      wish: typeof item.wish === 'string' ? item.wish : '',
      name: typeof item.name === 'string' ? item.name : '',
      at: Number.isFinite(item.at) ? item.at : Date.now(),
      cid: typeof item.cid === 'string' ? item.cid : '',
    });
  }

  state.ornaments.sort((a, b) => a.slot - b.slot);
  const maxSlot = state.ornaments.reduce((max, item) => Math.max(max, item.slot), -1);
  const declaredNext = Number.isInteger(raw.nextSlot) && raw.nextSlot >= 0 ? raw.nextSlot : 0;
  state.nextSlot = Math.max(declaredNext, maxSlot + 1);

  const witnesses = Array.isArray(raw.witnesses) ? raw.witnesses : [];
  const seenWitness = new Set();
  for (const item of witnesses) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.cid !== 'string' || item.cid === '' || seenWitness.has(item.cid)) continue;
    seenWitness.add(item.cid);
    state.witnesses.push({
      cid: item.cid,
      at: Number.isFinite(item.at) ? item.at : Date.now(),
      ordinal: state.witnesses.length + 1,
    });
  }

  // 站点署名覆盖：老数据没有 site 字段 → 视为未设置
  if (raw.site && typeof raw.site === 'object' && !Array.isArray(raw.site)) {
    if (typeof raw.site.hostName === 'string') state.site.hostName = raw.site.hostName;
    if (typeof raw.site.siteTitle === 'string') state.site.siteTitle = raw.site.siteTitle;
  }

  return { state, dropped };
}
