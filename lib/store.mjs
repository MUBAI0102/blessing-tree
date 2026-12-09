// 存储抽象 v2（多树）：后端可以是本地 JSON 文件（默认）或 Upstash Redis REST。
// 所有写操作在本进程内串行排队；Redis 模式再用 EVAL 做 CAS，多实例并发写也不会丢数据。
import { randomBytes } from 'node:crypto';
import { createBackend } from './storage/index.mjs';
import { normalizeState, treeTitle } from './state.mjs';
import { HttpError, limitReached, notFound, treeFull } from './errors.mjs';

const MAX_WRITE_ATTEMPTS = 8;
const ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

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
  #maxWishesPerTreePerCid;
  #state;
  /** @type {Promise<unknown>} 本进程写队列 */
  #queue = Promise.resolve();
  #syncedAt = 0;
  #migrated = false;

  constructor(backend, config, log) {
    this.#backend = backend;
    this.#log = log;
    this.#maxSlots = config.maxSlots;
    this.#maxWishesPerTreePerCid = config.maxWishesPerTreePerCid;
    this.#state = { version: 2, trees: {} };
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

  get treeCount() {
    return Object.keys(this.#state.trees).length;
  }

  get wishCount() {
    return this.trees().reduce((total, tree) => total + tree.wishes.length, 0);
  }

  /** 内部树列表（只读用途；对外必须走 serialize.mjs） */
  trees() {
    return Object.values(this.#state.trees);
  }

  /** 内部单树（只读用途） */
  treeById(id) {
    return this.#state.trees[id] || null;
  }

  /** 某人种的树（每人最多 1 棵） */
  myTree(cid) {
    if (!cid) return null;
    return this.trees().find((tree) => tree.creatorCid && tree.creatorCid === cid) || null;
  }

  /** 读请求前同步一次（仅 Redis 模式、最多 1 秒一次） */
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
    const { state, dropped, migrated } = normalizeState(data);
    this.#state = state;
    this.#syncedAt = Date.now();
    this.#migrated = migrated;
    if (migrated) {
      const legacy = state.trees.legacy;
      this.#log(`检测到旧版单树数据，已迁移为 /t/legacy（${legacy ? legacy.wishes.length : 0} 条祝福）`);
    }
    if (dropped > 0) this.#log(`校验时丢弃了 ${dropped} 条不合法记录`);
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
          if (error instanceof HttpError) throw error; // 业务错误不重试
          lastError = error;
          this.#log(`写入存储失败（第 ${attempt + 1}/${MAX_WRITE_ATTEMPTS} 次）：${error.message}`);
        }
        await sleep(retryDelay(attempt));
      }
      throw lastError || new Error('数据写入冲突太频繁，请稍后再试');
    });
  }

  /** 8 位 base36 小写随机 id，碰撞重试；保留 "legacy" 给迁移数据 */
  #newTreeId(state) {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      let id = '';
      for (let index = 0; index < 8; index += 1) {
        id += ID_ALPHABET[randomBytes(1)[0] % ID_ALPHABET.length];
      }
      if (id !== 'legacy' && !state.trees[id]) return id;
    }
    throw new Error('无法生成唯一的树 id');
  }

  #newWishId(tree) {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const id = `o_${randomBytes(3).toString('hex')}`;
      if (!tree.wishes.some((item) => item.id === id)) return id;
    }
    return `o_${randomBytes(6).toString('hex')}`;
  }

  // ---- 写操作 -----------------------------------------------------------

  /**
   * 种一棵树（每个 cid 最多 1 棵）。
   * @returns {Promise<{created: boolean, tree: any}>} created=false 表示已有树
   */
  async createTree({ hostName, background, cid, at }) {
    return this.#mutate((state) => {
      const existing = Object.values(state.trees).find((tree) => tree.creatorCid && tree.creatorCid === cid);
      if (existing) return { created: false, tree: existing };
      const id = this.#newTreeId(state);
      const tree = {
        id,
        hostName,
        title: treeTitle(hostName),
        background,
        createdAt: at,
        creatorCid: cid,
        witnessCids: [],
        nextSlot: 0,
        wishes: [],
      };
      state.trees[id] = tree;
      return { created: true, tree };
    });
  }

  /**
   * 在某棵树上挂一条祝福（每树每人限 1 条）。
   * @param {{wish:string,name:string,shape:string,color:string}} payload
   */
  async addWish(treeId, cid, payload, at) {
    return this.#mutate((state) => {
      const tree = state.trees[treeId];
      if (!tree) throw notFound('找不到这棵树');
      const used = tree.wishes.reduce((total, item) => (item.cid === cid ? total + 1 : total), 0);
      if (used >= this.#maxWishesPerTreePerCid) {
        throw limitReached('每棵树每人只能写 1 个祝福');
      }
      if (tree.wishes.length >= this.#maxSlots || tree.nextSlot >= this.#maxSlots) {
        throw treeFull();
      }
      const record = {
        id: this.#newWishId(tree),
        slot: tree.nextSlot,
        shape: payload.shape,
        color: payload.color,
        wish: payload.wish,
        name: payload.name,
        cid,
        at,
      };
      tree.nextSlot += 1;
      tree.wishes.push(record);
      return record;
    });
  }

  /** 作者本人 + 点亮前：改祝福 */
  async patchWish(treeId, wishId, cid, changes) {
    return this.#mutate((state) => {
      const tree = state.trees[treeId];
      if (!tree) throw notFound('找不到这棵树');
      const record = tree.wishes.find((item) => item.id === wishId && item.cid === cid);
      if (!record) throw notFound('祝福不存在，或不属于你');
      for (const key of ['wish', 'name', 'shape', 'color']) {
        if (changes[key] !== undefined) record[key] = changes[key];
      }
      return record;
    });
  }

  /** 作者本人 + 点亮前：删祝福 */
  async deleteWish(treeId, wishId, cid) {
    return this.#mutate((state) => {
      const tree = state.trees[treeId];
      if (!tree) throw notFound('找不到这棵树');
      const index = tree.wishes.findIndex((item) => item.id === wishId && item.cid === cid);
      if (index < 0) throw notFound('祝福不存在，或不属于你');
      tree.wishes.splice(index, 1);
      return tree.wishes.length;
    });
  }

  /** 树主改名（点亮前） */
  async renameTree(treeId, cid, hostName) {
    return this.#mutate((state) => {
      const tree = state.trees[treeId];
      if (!tree) throw notFound('找不到这棵树');
      if (!tree.creatorCid || tree.creatorCid !== cid) {
        throw notFound('只有这棵树的主人才能改名');
      }
      tree.hostName = hostName;
      tree.title = treeTitle(hostName);
      return tree;
    });
  }

  /** 点亮见证：按 cid 去重 */
  async addWitness(treeId, cid, at) {
    return this.#mutate((state) => {
      const tree = state.trees[treeId];
      if (!tree) throw notFound('找不到这棵树');
      const index = tree.witnessCids.indexOf(cid);
      if (index >= 0) {
        return { ordinal: index + 1, witnessed: tree.witnessCids.length, isNew: false };
      }
      tree.witnessCids.push(cid);
      return { ordinal: tree.witnessCids.length, witnessed: tree.witnessCids.length, isNew: true };
    });
  }

  /**
   * 树主删树（点亮前）：只有 creatorCid 本人可以删；删掉后同一个人可以重新种一棵。
   * @returns {Promise<number>} 被一起删掉的祝福数
   */
  async deleteTree(treeId, cid) {
    return this.#mutate((state) => {
      const tree = state.trees[treeId];
      if (!tree) throw notFound('找不到这棵树');
      if (!tree.creatorCid || tree.creatorCid !== cid) {
        throw notFound('只有这棵树的主人才能删除');
      }
      const removedWishes = tree.wishes.length;
      delete state.trees[treeId];
      return removedWishes;
    });
  }

  /** 管理端删整棵树，返回删掉的祝福数 */
  async adminDeleteTree(treeId) {
    return this.#mutate((state) => {
      const tree = state.trees[treeId];
      if (!tree) throw notFound('找不到这棵树');
      const removed = tree.wishes.length;
      delete state.trees[treeId];
      return removed;
    });
  }

  /** 管理端删单条祝福 */
  async adminDeleteWish(treeId, wishId) {
    return this.#mutate((state) => {
      const tree = state.trees[treeId];
      if (!tree) throw notFound('找不到这棵树');
      const index = tree.wishes.findIndex((item) => item.id === wishId);
      if (index < 0) throw notFound('祝福不存在');
      tree.wishes.splice(index, 1);
      return tree.wishes.length;
    });
  }
}
