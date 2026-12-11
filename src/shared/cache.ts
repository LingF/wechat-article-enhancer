/** 缓存判定（纯函数）与 chrome.storage 封装（可注入 fake 以便测试）。 */

import { CACHE_TTL_MS, STORAGE_CACHE_PREFIX, STORAGE_SETTINGS_KEY } from './constants';
import type { CacheEntry, Settings } from './types';
import { DEFAULT_BASE_URL, DEFAULT_MODEL } from './constants';

export function isFresh(entry: CacheEntry, now: number, promptVersion: string): boolean {
  if (entry.promptVersion !== promptVersion) return false;
  if (!Number.isFinite(entry.at)) return false;
  return now - entry.at >= 0 && now - entry.at < CACHE_TTL_MS;
}

export function cacheStorageKey(hashed: string): string {
  return `${STORAGE_CACHE_PREFIX}${hashed}`;
}

/** chrome.storage.local 的最小接口，便于测试注入内存实现。 */
export interface KeyValueStore {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string[]): Promise<void>;
  /**
   * 读取全部键。chrome.storage.local.get(keys) 只按精确键返回，
   * 不支持前缀列举，因此清理过期缓存必须走「取全部再过滤」。
   * 测试 fake 可不实现此方法，此时回退到前缀 get。
   */
  getAll?(): Promise<Record<string, unknown>>;
}

export const chromeStore: KeyValueStore = {
  async get(keys) {
    return chrome.storage.local.get(keys);
  },
  async set(items) {
    await chrome.storage.local.set(items);
  },
  async remove(keys) {
    await chrome.storage.local.remove(keys);
  },
  async getAll() {
    return chrome.storage.local.get(null);
  },
};

export function defaultSettings(): Settings {
  return {
    baseURL: DEFAULT_BASE_URL,
    model: DEFAULT_MODEL,
    apiKey: '',
    sidebarEnabled: true,
  };
}

/** 合并存储值，缺字段用默认值补齐；类型不符则回落默认，避免脏数据炸掉扩展。 */
export function normalizeSettings(raw: unknown): Settings {
  const base = defaultSettings();
  if (typeof raw !== 'object' || raw === null) return base;
  const value = raw as Partial<Record<keyof Settings, unknown>>;
  return {
    baseURL: typeof value.baseURL === 'string' && value.baseURL.trim() ? value.baseURL.trim() : base.baseURL,
    model: typeof value.model === 'string' && value.model.trim() ? value.model.trim() : base.model,
    apiKey: typeof value.apiKey === 'string' ? value.apiKey : base.apiKey,
    sidebarEnabled: typeof value.sidebarEnabled === 'boolean' ? value.sidebarEnabled : base.sidebarEnabled,
  };
}

export async function readSettings(store: KeyValueStore): Promise<Settings> {
  const record = await store.get([STORAGE_SETTINGS_KEY]);
  return normalizeSettings(record[STORAGE_SETTINGS_KEY]);
}

export async function writeSettings(store: KeyValueStore, settings: Settings): Promise<void> {
  await store.set({ [STORAGE_SETTINGS_KEY]: settings });
}

export async function readCacheEntry(
  store: KeyValueStore,
  hashed: string,
): Promise<CacheEntry | null> {
  const key = cacheStorageKey(hashed);
  const record = await store.get([key]);
  const raw = record[key];
  if (typeof raw !== 'object' || raw === null) return null;
  const value = raw as Partial<CacheEntry>;
  if (typeof value.summary !== 'string' || typeof value.at !== 'number') return null;
  return {
    summary: value.summary,
    model: typeof value.model === 'string' ? value.model : '',
    promptVersion: typeof value.promptVersion === 'string' ? value.promptVersion : '',
    at: value.at,
  };
}

export async function writeCacheEntry(
  store: KeyValueStore,
  hashed: string,
  entry: CacheEntry,
): Promise<void> {
  await store.set({ [cacheStorageKey(hashed)]: entry });
}

export async function clearExpiredCache(store: KeyValueStore, now: number, promptVersion: string): Promise<void> {
  // 真实 Chrome 不支持前缀列举，必须整体取出再过滤。
  const all = store.getAll ? await store.getAll() : await store.get([STORAGE_CACHE_PREFIX]);
  const record = all as Record<string, unknown>;
  const stale: string[] = [];
  for (const [key, value] of Object.entries(record)) {
    if (!key.startsWith(STORAGE_CACHE_PREFIX)) continue;
    if (typeof value !== 'object' || value === null) {
      stale.push(key);
      continue;
    }
    const entry = value as Partial<CacheEntry>;
    if (
      typeof entry.at !== 'number' ||
      typeof entry.summary !== 'string' ||
      entry.promptVersion !== promptVersion ||
      now - entry.at >= CACHE_TTL_MS
    ) {
      stale.push(key);
    }
  }
  if (stale.length > 0) await store.remove(stale);
}