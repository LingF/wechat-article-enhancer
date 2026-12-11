/** 跨模块共享的数据结构。 */

export interface Settings {
  baseURL: string;
  model: string;
  /** 明文存放在 chrome.storage.local，仅本机可见。 */
  apiKey: string;
  sidebarEnabled: boolean;
}

/** 传给页面侧的脱敏设置：绝不包含 apiKey 明文。 */
export interface PublicSettings {
  baseURL: string;
  model: string;
  hasKey: boolean;
  sidebarEnabled: boolean;
}

export interface TocItem {
  /** 1..4，越小层级越高。 */
  level: number;
  text: string;
  /** 注入到正文标题上的锚点 id。 */
  id: string;
}

export interface SummaryResult {
  summary: string;
  cached: boolean;
  model: string;
  at: number;
  /** summary 是否因超长被截断（模型未遵守 100 字约束时的兜底标记）。 */
  truncated: boolean;
}

export interface CacheEntry {
  summary: string;
  model: string;
  promptVersion: string;
  at: number;
}