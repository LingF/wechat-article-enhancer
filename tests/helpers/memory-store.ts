/**
 * 测试用内存版 KeyValueStore（对齐 chrome.storage.local 的最小接口）。
 *
 * getAll() 对应 chrome.storage.local.get(null)：返回全部键，是 clearExpiredCache 的主路径。
 * get(keys) 语义：先按精确键匹配；若没有精确键，则按前缀返回所有匹配项——只用于模拟
 * 没有实现 getAll 的 fake，验证 clearExpiredCache 的回退分支。
 */

import type { KeyValueStore } from '@/shared/cache';

export interface MemoryStore {
  store: KeyValueStore;
  /** 直接访问底层数据，便于准备脏数据与断言清理结果。 */
  data: Map<string, unknown>;
}

export function createMemoryStore(initial: Record<string, unknown> = {}): MemoryStore {
  const data = new Map<string, unknown>(Object.entries(initial));

  const store: KeyValueStore = {
    async get(keys) {
      const result: Record<string, unknown> = {};
      for (const key of keys) {
        if (data.has(key)) {
          result[key] = data.get(key);
          continue;
        }
        for (const [storedKey, value] of data) {
          if (storedKey.startsWith(key)) result[storedKey] = value;
        }
      }
      return result;
    },
    async getAll() {
      return Object.fromEntries(data);
    },
    async set(items) {
      for (const [key, value] of Object.entries(items)) data.set(key, value);
    },
    async remove(keys) {
      for (const key of keys) data.delete(key);
    },
  };

  return { store, data };
}