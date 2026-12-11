/** 全局常量：所有魔法数字集中于此，测试与实现共用同一来源。 */

/** 默认 LLM 地址（OpenAI 兼容），可在 options 页覆盖。 */
export const DEFAULT_BASE_URL = 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1';
/** 默认模型，可在 options 页覆盖。 */
export const DEFAULT_MODEL = 'deepseek-v4.1-flash-1017';

/** 提示词版本：变更提示词必须同步 +1，否则缓存不会失效。 */
export const PROMPT_VERSION = 'v1';

/** 正文送模型的最大字符数（按 Unicode 码点计）。 */
export const BODY_TEXT_LIMIT = 8000;
/** 核心观点上限（按 Unicode 码点计，含标点）。 */
export const SUMMARY_MAX_CHARS = 100;

export const LLM_TIMEOUT_MS = 30_000;
export const LLM_MAX_TOKENS = 512;
export const LLM_TEMPERATURE = 0.2;

export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/** 标题少于该数量时不渲染目录面板（仍保留右下角操作条）。 */
export const MIN_TOC_ITEMS = 3;
/** 等待正文容器出现的最长时间。 */
export const CONTENT_WAIT_MS = 5_000;
/** 分享图渲染超时。 */
export const RENDER_TIMEOUT_MS = 3_000;

/** 分享图尺寸：小红书竖版 3:4（1080×1440），固定画布便于直接发布。 */
export const SHARE_WIDTH = 1080;
export const SHARE_HEIGHT = 1440;

export const STORAGE_SETTINGS_KEY = 'wae.settings';
export const STORAGE_CACHE_PREFIX = 'wae.cache.';

/** 内容脚本 → 背景页的消息前缀。 */
export const MSG_PREFIX = 'WAE_';