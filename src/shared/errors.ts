/** 错误码与用户可读文案。分类必须稳定：UI 依赖 code 决定「重试 / 去配置 / 等一会儿」。 */

export type ErrorCode =
  | 'E_NO_KEY'
  | 'E_PERMISSION'
  | 'E_UNAUTHORIZED'
  | 'E_RATE_LIMIT'
  | 'E_SERVER'
  | 'E_TIMEOUT'
  | 'E_NETWORK'
  | 'E_BAD_JSON'
  | 'E_NO_CONTENT'
  | 'E_NO_IMAGE'
  | 'E_DOWNLOAD'
  | 'E_STORAGE'
  | 'E_RENDER'
  | 'E_VALIDATION'
  | 'E_BAD_SENDER'
  | 'E_UNKNOWN';

export interface ErrorBody {
  code: ErrorCode;
  message: string;
}

export interface Failure {
  ok: false;
  error: ErrorBody;
}

export function fail(code: ErrorCode, message?: string): Failure {
  return { ok: false, error: { code, message: message ?? ERROR_TEXT[code] } };
}

export const ERROR_TEXT: Record<ErrorCode, string> = {
  E_NO_KEY: '还没有配置 API Key，请先在扩展设置里填写。',
  E_PERMISSION: '尚未授权访问该模型地址，请在设置页重新保存以授权。',
  E_UNAUTHORIZED: 'API Key 无效或已过期，请检查设置。',
  E_RATE_LIMIT: '请求过于频繁或额度不足，请稍后再试。',
  E_SERVER: '模型服务暂时不可用，请稍后再试。',
  E_TIMEOUT: '请求超时（30 秒），请重试。',
  E_NETWORK: '网络请求失败，请检查网络或模型地址。',
  E_BAD_JSON: '模型返回的内容不是合法 JSON，本次生成已作废。',
  E_NO_CONTENT: '没有找到可分析的正文内容。',
  E_NO_IMAGE: '这篇文章里没有找到可看的插图。',
  E_DOWNLOAD: '图片下载失败，请稍后重试。',
  E_STORAGE: '读取或写入本地存储失败。',
  E_RENDER: '分享图渲染超时，请重试。',
  E_VALIDATION: '设置项不合法，请检查地址与模型名。',
  E_BAD_SENDER: '拒绝来自非扩展页面的请求。',
  E_UNKNOWN: '未知错误，请重试。',
};

export function errorText(code: ErrorCode): string {
  return ERROR_TEXT[code] ?? ERROR_TEXT.E_UNKNOWN;
}

/** HTTP 状态 → 错误码。 */
export function mapHttpStatus(status: number): ErrorCode {
  if (status === 401 || status === 403) return 'E_UNAUTHORIZED';
  if (status === 429) return 'E_RATE_LIMIT';
  if (status >= 500) return 'E_SERVER';
  return 'E_UNKNOWN';
}

/** 该错误是否值得让用户点「重试」：鉴权/权限类必须先改配置。 */
export function isRetryable(code: ErrorCode): boolean {
  return code !== 'E_NO_KEY' && code !== 'E_PERMISSION' && code !== 'E_UNAUTHORIZED' && code !== 'E_VALIDATION';
}