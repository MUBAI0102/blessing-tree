// 本地 JSON 文件存储后端（默认）：原子写 tmp+rename、启动容错、每日 .bak。
import { mkdir, open, readFile, rename, copyFile, readdir, rm, stat } from 'node:fs/promises';
import { dirname, basename, join } from 'node:path';

let tmpSeq = 0;

/** 上海时区的 YYYYMMDD，用于每日备份命名 */
export function shanghaiDay(ms = Date.now()) {
  const text = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ms));
  return text.replace(/-/g, '');
}

/** 写临时文件再 rename，落盘前 fsync */
async function writeAtomic(file, text) {
  const dir = dirname(file);
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `.${basename(file)}.${process.pid}.${Date.now().toString(36)}.${(tmpSeq += 1)}.tmp`);
  let handle = null;
  try {
    handle = await open(tmp, 'w');
    await handle.writeFile(text, 'utf8');
    await handle.sync();
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
  try {
    await rename(tmp, file);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
}

export class FileBackend {
  /** @type {'file'} */
  name = 'file';
  /** 单进程内状态即权威，不需要读时回源 */
  syncOnRead = false;

  #file;
  #log;
  #backupDaily;
  #backupKeepDays;
  #backupDay = '';

  /**
   * @param {ReturnType<import('../config.mjs').loadConfig>} config
   * @param {(msg: string) => void} log
   */
  constructor(config, log) {
    this.#file = config.dataFile;
    this.#log = log;
    this.#backupDaily = config.backupDaily;
    this.#backupKeepDays = config.backupKeepDays;
  }

  describe() {
    return { kind: 'file', file: this.#file };
  }

  /**
   * 读取数据文件；缺失返回 null，损坏改名 .corrupt-* 后返回 null。
   * @returns {Promise<{data: unknown, version: null}>}
   */
  async load() {
    let raw;
    try {
      raw = await readFile(this.#file, 'utf8');
    } catch (error) {
      if (error && error.code !== 'ENOENT') {
        this.#log(`读取数据文件失败（${error.code || error.message}），以空数据继续`);
      }
      return { data: null, version: null };
    }
    try {
      return { data: JSON.parse(raw), version: null };
    } catch (error) {
      const corrupt = `${this.#file}.corrupt-${Date.now()}`;
      try {
        await rename(this.#file, corrupt);
        this.#log(`数据文件损坏（${error.message}），已改名为 ${basename(corrupt)} 并以空数据继续`);
      } catch (renameError) {
        this.#log(`数据文件损坏（${error.message}），且无法备份（${renameError.message}），以空数据继续`);
      }
      return { data: null, version: null };
    }
  }

  /**
   * 原子写入整份快照。
   * @param {string} rawText
   * @returns {Promise<boolean>} 单进程串行写，总是成功
   */
  async save(rawText) {
    await this.#maybeBackup();
    await writeAtomic(this.#file, rawText);
    return true;
  }

  /** 每天第一次写盘前备份上一版；失败只记日志，不阻断写入 */
  async #maybeBackup() {
    if (!this.#backupDaily) return;
    const day = shanghaiDay();
    if (this.#backupDay === day) return;
    try {
      const info = await stat(this.#file).catch(() => null);
      if (!info || !info.isFile()) return; // 还没有数据文件，先不备份
      const backup = `${this.#file}.${day}.bak`;
      const exists = await stat(backup).then(() => true, () => false);
      if (!exists) {
        await copyFile(this.#file, backup);
        this.#log(`已备份数据文件 → ${basename(backup)}`);
      }
      this.#backupDay = day;
      await this.#pruneBackups(day);
    } catch (error) {
      this.#log(`每日备份失败（已忽略）：${error.message}`);
    }
  }

  async #pruneBackups(today) {
    const dir = dirname(this.#file);
    const prefix = `${basename(this.#file)}.`;
    const cutoff = shanghaiDay(Date.now() - this.#backupKeepDays * 86400000);
    let names;
    try {
      names = await readdir(dir);
    } catch {
      return;
    }
    for (const name of names) {
      if (!name.startsWith(prefix) || !name.endsWith('.bak')) continue;
      const day = name.slice(prefix.length, -'.bak'.length);
      if (!/^\d{8}$/.test(day)) continue;
      if (day < cutoff) await rm(join(dir, name), { force: true }).catch(() => {});
    }
  }
}
