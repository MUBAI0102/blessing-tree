// Upstash Redis REST 存储后端（可选，给没有持久磁盘的免费 PaaS 用）。
// 只依赖全局 fetch，零 SDK；整份状态存一个 key，写入用 EVAL 做 CAS（比较并交换），
// 多实例/并发写时不会互相覆盖。免费额度见 deploy/PLATFORMS.md。
//
// 环境变量：
//   UPSTASH_REDIS_REST_URL   例如 https://xxx.upstash.io
//   UPSTASH_REDIS_REST_TOKEN Upstash 控制台的 REST token
//   UPSTASH_STATE_KEY        可选，默认 tree:state:v1

/** 比较并交换：当前值等于期望值时写入新值，返回 1；否则 0 */
const CAS_SCRIPT = "if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('SET', KEYS[1], ARGV[2]); return 1 else return 0 end";

export class UpstashBackend {
  /** @type {'upstash'} */
  name = 'upstash';
  /** 多实例部署时，读请求需要定期回源，否则会读到旧缓存 */
  syncOnRead = true;

  #url;
  #token;
  #key;
  #log;
  #commands = 0;

  /**
   * @param {{url: string, token: string, key?: string}} options
   * @param {(msg: string) => void} [log]
   */
  constructor({ url, token, key = 'tree:state:v1' }, log = () => {}) {
    this.#url = String(url).replace(/\/+$/, '');
    this.#token = String(token);
    this.#key = key;
    this.#log = log;
  }

  describe() {
    return { kind: 'upstash', url: this.#url, key: this.#key };
  }

  /** 发出了多少条 Redis 命令（诊断用） */
  get commandCount() {
    return this.#commands;
  }

  async #command(command) {
    this.#commands += 1;
    const response = await fetch(this.#url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.#token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      throw new Error(`Upstash REST HTTP ${response.status}`);
    }
    const payload = await response.json();
    if (payload && payload.error) {
      throw new Error(`Upstash REST：${payload.error}`);
    }
    return payload ? payload.result : null;
  }

  /**
   * 读取当前快照。
   * @returns {Promise<{data: unknown, version: string|null}>}
   */
  async load() {
    const raw = await this.#command(['GET', this.#key]);
    if (raw === null || raw === undefined) return { data: null, version: null };
    try {
      return { data: JSON.parse(String(raw)), version: String(raw) };
    } catch {
      this.#log('Upstash 里的数据不是合法 JSON，已忽略（下次写入会覆盖为正确结构）');
      return { data: null, version: String(raw) };
    }
  }

  /**
   * 带乐观锁的整份写入。
   * @param {string} rawText
   * @param {string|null} version 读取时的原始值；null 表示「仅在 key 不存在时写入」
   * @returns {Promise<boolean>} false 表示期间被别的实例改过，需要重读重试
   */
  async save(rawText, version) {
    if (version === null) {
      const result = await this.#command(['SET', this.#key, rawText, 'NX']);
      return result === 'OK';
    }
    const result = await this.#command(['EVAL', CAS_SCRIPT, '1', this.#key, version, rawText]);
    return Number(result) === 1;
  }
}
