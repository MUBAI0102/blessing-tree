// 内存滑动窗口限流（契约 §6.3「每 IP 每小时最多 20 次写操作」，内存即可）。
// 只统计「成功写入」，被校验/锁定挡下的请求不占配额；窗口用真实 Date.now()，
// 不受 NOW_OVERRIDE 影响（否则 QA 固定时间会永久锁死额度）。
export function createRateLimiter({ limit, windowMs }) {
  /** @type {Map<string, number[]>} key → 命中时间戳（升序） */
  const buckets = new Map();
  const maxKeys = 5000;

  function pruneStale(nowMs) {
    if (buckets.size <= maxKeys) return;
    for (const [key, hits] of buckets) {
      const alive = hits.filter((t) => t > nowMs - windowMs);
      if (alive.length > 0) buckets.set(key, alive);
      else buckets.delete(key);
    }
  }

  return {
    /**
     * @param {string} key
     * @param {number} [nowMs]
     * @returns {{ok:boolean, remaining:number, retryAfter:number}}
     */
    check(key, nowMs = Date.now()) {
      const hits = buckets.get(key);
      if (!hits || hits.length === 0) return { ok: true, remaining: limit, retryAfter: 0 };
      const cutoff = nowMs - windowMs;
      while (hits.length > 0 && hits[0] <= cutoff) hits.shift();
      if (hits.length === 0) {
        buckets.delete(key);
        return { ok: true, remaining: limit, retryAfter: 0 };
      }
      if (hits.length >= limit) {
        const retryAfter = Math.max(1, Math.ceil((hits[0] + windowMs - nowMs) / 1000));
        return { ok: false, remaining: 0, retryAfter };
      }
      return { ok: true, remaining: limit - hits.length, retryAfter: 0 };
    },

    /** 记一次成功写入 @param {string} key @param {number} [nowMs] */
    hit(key, nowMs = Date.now()) {
      const hits = buckets.get(key);
      if (hits) hits.push(nowMs);
      else buckets.set(key, [nowMs]);
      pruneStale(nowMs);
    },

    reset() {
      buckets.clear();
    },

    get size() {
      return buckets.size;
    },
  };
}
