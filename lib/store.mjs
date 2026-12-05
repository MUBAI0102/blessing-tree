// 存储抽象（契约 §6.7）：后端可以是本地 JSON 文件（默认）或 Upstash Redis REST。
// 所有写操作在本进程内串行排队；Redis 模式再用 EVAL 做 CAS，多实例并发写也不会丢数据。
// 对外 API 与旧版一致：size / all / mine / countForCid / witnessedCount / witnessOf /
// add / patch / remove / removeAny / addWitness / close，另加 refresh / describe。
import { randomBytes } from 'node:crypto';
import { createBackend } from './storage/index.mjs';
import { normalizeState } from './state.mjs';
import { HttpError, limitReached, notFound, serverError } from './errors.mjs';

const MAX_WRITE_ATTEMPTS = 8;

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

/** 冲突重试退避：少量抖动，避免两个实例同步撞车 */
function retryDelay(attempt) {
  return 5 + attempt * 15 + Math.floor(Math.random() * 20);
}

export class Store {
  #backend;
  #log;
  #maxSlots;
  #maxWishesPerCid;
  #state;
  /** @type {Promise<unknown>} 本进程写队列 */
  #queue = Promise.resolve();
  #syncedAt = 0;

  constructor(backend, config, log) {
    this.#backend = backend;
    this.#log = log;
    this.#maxSlots = config.maxSlots;
    this.#maxWishesPerCid = config.maxWishesPerCid;
    this.#state = { version: 1, nextSlot: 0, ornaments: [], witnesses: [] };
  }

  /**
   * @param {ReturnType<import('./config.mjs').loadConfig>} config
   * @param {(msg: string) => void} [log]
   */
  static async load(config, log = () => {}) {
    const backend = createBackend(config, log);
    const store = new Store(backend, config, log);
    await store.#reloadWithRetry();
    return store;
  }

  /** 存储后端描述（启动日志用） */
  describe() {
    return this.#backend.describe();
  }

  get size() {
    return this.#state.ornaments.length;
  }

  /** 内部记录（只读用途；对外必须走 serialize.mjs） */
  all() {
    return this.#state.ornaments;
  }

  mine(cid) {
    if (!cid) return [];
    return this.#state.ornaments.filter((item) => item.cid === cid);
  }

  countForCid(cid) {
    if (!cid) return 0;
    return this.#state.ornaments.reduce((total, item) => (item.cid === cid ? total + 1 : total), 0);
  }

  witnessedCount() {
    return this.#state.witnesses.length;
  }

  witnessOf(cid) {
    return this.#state.witnesses.find((item) => item.cid === cid) || null;
  }

  /**
   * 站点署名覆盖（管理页设置）。null = 未设置；空串 = 显式清空。
   * @returns {{hostName: string|null, siteTitle: string|null}}
   */
  siteOverrides() {
    return { hostName: this.#state.site.hostName, siteTitle: this.#state.site.siteTitle };
  }

  /**
   * 读请求前同步一次（仅 Redis 模式、最多 1 秒一次），避免多实例下读到过期缓存。
   * 文件模式是单进程权威状态，直接 no-op。
   */
  async refresh() {
    if (!this.#backend.syncOnRead) return;
    if (Date.now() - this.#syncedAt < 1000) return;
    try {
      await this.#reload();
    } catch (error) {
      this.#log(`从存储同步失败（继续用内存缓存）：${error.message}`);
    }
  }

  /** 等所有已排队的写操作完成（优雅退出用） */
  async close() {
    await this.#queue.catch(() => {});
  }

  // ---- 内部实现 ---------------------------------------------------------

  async #reloadWithRetry() {
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await this.#reload();
        return;
      } catch (error) {
        lastError = error;
        this.#log(`读取存储失败（第 ${attempt + 1}/3 次）：${error.message}`);
        await sleep(300 + attempt * 700);
      }
    }
    throw new Error(`无法读取存储后端，启动中止：${lastError ? lastError.message : '未知错误'}`);
  }

  async #reload() {
    const { data } = await this.#backend.load();
    const { state, dropped } = normalizeState(data);
    this.#state = state;
    this.#syncedAt = Date.now();
    if (dropped > 0) this.#log(`校验时丢弃了 ${dropped} 条不合法的愿望记录`);
    return state;
  }

  async #enqueue(job) {
    const run = this.#queue.then(job, job);
    this.#queue = run.then(() => undefined, () => undefined);
    return run;
  }

  /**
   * 串行执行一次读-改-写；后端返回冲突就重读重试（mutator 必须是幂等的纯状态修改）。
   * @template T
   * @param {(state: any) => T} mutator
   * @returns {Promise<T>}
   */
  async #mutate(mutator) {
    return this.#enqueue(async () => {
      let lastError = null;
      for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt += 1) {
        try {
          const { data, version } = await this.#backend.load();
          this.#state = normalizeState(data).state;
          this.#syncedAt = Date.now();
          const result = mutator(this.#state);
          const raw = JSON.stringify(this.#state);
          if (await this.#backend.save(raw, version)) {
            this.#syncedAt = Date.now();
            return result;
          }
          this.#log('写入冲突（存储被其它实例更新），重读后重试');
        } catch (error) {
          if (error instanceof HttpError) throw error; // 业务校验错误不重试
          lastError = error;
          this.#log(`写入存储失败（第 ${attempt + 1}/${MAX_WRITE_ATTEMPTS} 次）：${error.message}`);
        }
        await sleep(retryDelay(attempt));
      }
      throw lastError || serverError('数据写入冲突太频繁，请稍后再试');
    });
  }

  #newId(state) {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const id = `o_${randomBytes(3).toString('hex')}`;
      if (!state.ornaments.some((item) => item.id === id)) return id;
    }
    return `o_${randomBytes(6).toString('hex')}`;
  }

  // ---- 写操作 -----------------------------------------------------------

  /**
   * 新增愿望；每 cid 上限、槽位上限在事务里检查。
   * @param {{cid:string, wish:string, name:string, shape:string, color:string, at:number}} input
   */
  async add({ cid, wish, name, shape, color, at }) {
    return this.#mutate((state) => {
      const used = state.ornaments.reduce((total, item) => (item.cid === cid ? total + 1 : total), 0);
      if (used >= this.#maxWishesPerCid) {
        throw limitReached(`每位访客最多挂 ${this.#maxWishesPerCid} 个愿望`);
      }
      if (state.ornaments.length >= this.#maxSlots || state.nextSlot >= this.#maxSlots) {
        throw limitReached('愿望树已经挂满了');
      }
      const record = {
        id: this.#newId(state),
        slot: state.nextSlot,
        shape,
        color,
        wish,
        name,
        at,
        cid,
      };
      state.nextSlot += 1;
      state.ornaments.push(record);
      return record;
    });
  }

  /** 仅本人可改：找不到或非本人一律 404，不泄漏存在性（契约 §6.4） */
  async patch(id, cid, changes) {
    return this.#mutate((state) => {
      const record = state.ornaments.find((item) => item.id === id && item.cid === cid);
      if (!record) throw notFound('愿望不存在，或不属于你');
      for (const key of ['wish', 'name', 'shape', 'color']) {
        if (changes[key] !== undefined) record[key] = changes[key];
      }
      return record;
    });
  }

  /** 仅本人可删 */
  async remove(id, cid) {
    return this.#mutate((state) => {
      const index = state.ornaments.findIndex((item) => item.id === id && item.cid === cid);
      if (index < 0) throw notFound('愿望不存在，或不属于你');
      state.ornaments.splice(index, 1);
      return state.ornaments.length;
    });
  }

  /** 管理端删除（不限本人） */
  async removeAny(id) {
    return this.#mutate((state) => {
      const index = state.ornaments.findIndex((item) => item.id === id);
      if (index < 0) throw notFound('愿望不存在');
      state.ornaments.splice(index, 1);
      return state.ornaments.length;
    });
  }

  /**
   * 设置站点署名覆盖（管理页「这棵树是谁的」）。
   * @param {{hostName?: string, siteTitle?: string}} patch 只更新出现的字段；空串表示清除
   * @returns {Promise<{hostName: string|null, siteTitle: string|null}>}
   */
  async setSite(patch) {
    return this.#mutate((state) => {
      if (!state.site || typeof state.site !== 'object') state.site = { hostName: null, siteTitle: null };
      if (patch.hostName !== undefined) state.site.hostName = patch.hostName;
      if (patch.siteTitle !== undefined) state.site.siteTitle = patch.siteTitle;
      return { hostName: state.site.hostName, siteTitle: state.site.siteTitle };
    });
  }

  /** 点亮见证：按 cid 去重，返回第几位 + 总数（契约 §6.5） */
  async addWitness(cid, at) {
    return this.#mutate((state) => {
      const existing = state.witnesses.find((item) => item.cid === cid);
      if (existing) {
        return { ordinal: existing.ordinal, witnessed: state.witnesses.length, isNew: false };
      }
      state.witnesses.push({ cid, at, ordinal: state.witnesses.length + 1 });
      return { ordinal: state.witnesses.length, witnessed: state.witnesses.length, isNew: true };
    });
  }
}
