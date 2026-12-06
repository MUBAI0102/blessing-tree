// 响应序列化白名单。这是产品的硬规则（契约 §6.2 / §11）：
// 点亮前 ornaments 只能有 {id,slot,shape,color,at}，绝不允许把 wish/name/cid 泄漏出去。
// 所有对外的祝福对象都必须经过这里的函数生成新对象，禁止直接 JSON.stringify 存储记录。

/**
 * 点亮前 / 任何公开列表用的「裸」挂饰。
 * @param {{id:string,slot:number,shape:string,color:string,at:number}} o
 */
export function serializeBare(o) {
  return { id: o.id, slot: o.slot, shape: o.shape, color: o.color, at: o.at };
}

/**
 * 含文字的挂饰：本人 mine、点亮后的 wishes、管理端列表。
 * @param {{id:string,slot:number,shape:string,color:string,wish:string,name:string,at:number}} o
 */
export function serializeFull(o) {
  return { id: o.id, slot: o.slot, shape: o.shape, color: o.color, wish: o.wish, name: o.name, at: o.at };
}

/** 创建/修改成功后的单个挂饰回包（契约 §6.3） */
export function serializeCreated(o) {
  return serializeFull(o);
}
