// 时间规则（契约 §2）：服务器 Date.now() 唯一裁量，NOW_OVERRIDE 仅供 QA 固定“现在”。
export function createClock(config) {
  /** @returns {number} 当前毫秒时间戳（固定值或真实时间） */
  function now() {
    return config.nowOverride == null ? Date.now() : config.nowOverride;
  }

  /** @param {number} ms @returns {'growing'|'lit'} */
  function phaseOf(ms) {
    return ms >= config.lightAt ? 'lit' : 'growing';
  }

  /** 0..1，保留 3 位小数（契约 §2） */
  function growthOf(ms) {
    const span = config.lightAt - config.startAt;
    if (!(span > 0)) return ms >= config.lightAt ? 1 : 0;
    const raw = (ms - config.startAt) / span;
    const clamped = Math.min(1, Math.max(0, raw));
    return Math.round(clamped * 1000) / 1000;
  }

  return { now, phaseOf, growthOf };
}
