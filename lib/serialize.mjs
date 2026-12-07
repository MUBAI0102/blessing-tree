// 响应序列化白名单。产品硬规则：
// 点亮前 ornaments 只能有 {id,slot,shape,color,at}，绝不允许把他人 wish/name/cid 泄漏出去。
// 所有对外的祝福对象都必须经过这里的函数生成新对象，禁止直接 JSON.stringify 存储记录。

/** 点亮前 / 公开列表用的「裸」挂饰 */
export function serializeBare(item) {
  return { id: item.id, slot: item.slot, shape: item.shape, color: item.color, at: item.at };
}

/** 含文字的挂饰：本人 mine、点亮后 wishes、管理端列表 */
export function serializeFull(item) {
  return {
    id: item.id,
    slot: item.slot,
    shape: item.shape,
    color: item.color,
    wish: item.wish,
    name: item.name,
    at: item.at,
  };
}

/**
 * 树的对外摘要（不含 creatorCid / witnessCids / wishes 内部 cid）。
 * @param {{id:string,title:string,hostName:string,createdAt:number,creatorCid:string,witnessCids:string[],wishes:unknown[]}} tree
 * @param {string|null} cid 当前请求者
 */
export function treeSummary(tree, cid) {
  return {
    id: tree.id,
    title: tree.title,
    hostName: tree.hostName,
    background: tree.background,
    createdAt: tree.createdAt,
    isOwner: Boolean(cid && tree.creatorCid && tree.creatorCid === cid),
    total: tree.wishes.length,
    witnessed: tree.witnessCids.length,
  };
}

/** 分享路径 */
export function sharePath(id) {
  return `/t/${id}`;
}
