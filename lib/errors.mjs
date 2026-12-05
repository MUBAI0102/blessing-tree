// 统一错误类型：HTTP 状态 + 契约错误码（BAD_INPUT | UNAUTHORIZED | RATE_LIMITED |
// LIMIT_REACHED | LOCKED | NOT_FOUND | SERVER_ERROR）。
export class HttpError extends Error {
  /**
   * @param {number} status HTTP 状态码
   * @param {string} code 契约错误码
   * @param {string} message 给用户看的中文提示
   * @param {{headers?: Record<string,string>}} [options]
   */
  constructor(status, code, message, options = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.headers = options.headers || {};
  }
}

export const badInput = (message) => new HttpError(400, 'BAD_INPUT', message);
export const unauthorized = (message = '身份凭证无效') => new HttpError(401, 'UNAUTHORIZED', message);
export const notFound = (message = '找不到这个资源') => new HttpError(404, 'NOT_FOUND', message);
export const locked = (message = '愿望树已经点亮，挂愿望的入口已封存') => new HttpError(409, 'LOCKED', message);
export const limitReached = (message) => new HttpError(409, 'LIMIT_REACHED', message);
export const serverError = (message = '服务器开小差了') => new HttpError(500, 'SERVER_ERROR', message);
