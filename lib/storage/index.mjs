// 存储后端选择：默认本地 JSON 文件；配了 Upstash 就用 Redis REST。
import { FileBackend } from './file-backend.mjs';
import { UpstashBackend } from './upstash-backend.mjs';

/**
 * @param {ReturnType<import('../config.mjs').loadConfig>} config
 * @param {(msg: string) => void} log
 * @returns {FileBackend | UpstashBackend}
 */
export function createBackend(config, log) {
  if (config.storage === 'upstash') {
    return new UpstashBackend(
      { url: config.upstashUrl, token: config.upstashToken, key: config.upstashKey },
      log,
    );
  }
  return new FileBackend(config, log);
}

export { FileBackend, UpstashBackend };
