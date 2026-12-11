import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  cacheStorageKey,
  chromeStore,
  clearExpiredCache,
  defaultSettings,
  isFresh,
  normalizeSettings,
  readCacheEntry,
  readSettings,
  writeCacheEntry,
  writeSettings,
  type KeyValueStore,
} from '@/shared/cache';
import {
  CACHE_TTL_MS,
  DEFAULT_BASE_URL,
  DEFAULT_MODEL,
  STORAGE_CACHE_PREFIX,
  STORAGE_SETTINGS_KEY,
} from '@/shared/constants';
import type { CacheEntry, Settings } from '@/shared/types';
import { createMemoryStore } from './helpers/memory-store';

const NOW = 1_700_000_000_000;
const HOUR = 60 * 60 * 1000;
const PROMPT_VERSION = 'v1';

function entry(overrides: Partial<CacheEntry> = {}): CacheEntry {
  return { summary: '摘要', model: 'model-a', promptVersion: PROMPT_VERSION, at: NOW - HOUR, ...overrides };
}

describe('isFresh', () => {
  it('23 小时前的条目仍然新鲜', () => {
    expect(isFresh(entry({ at: NOW - 23 * HOUR }), NOW, PROMPT_VERSION)).toBe(true);
  });

  it('25 小时前的条目已过期', () => {
    expect(isFresh(entry({ at: NOW - 25 * HOUR }), NOW, PROMPT_VERSION)).toBe(false);
  });

  it('恰好 24 小时（TTL 边界）判过期', () => {
    expect(isFresh(entry({ at: NOW - CACHE_TTL_MS }), NOW, PROMPT_VERSION)).toBe(false);
    expect(isFresh(entry({ at: NOW - CACHE_TTL_MS + 1 }), NOW, PROMPT_VERSION)).toBe(true);
  });

  it('promptVersion 不符时判过期', () => {
    expect(isFresh(entry({ at: NOW - HOUR, promptVersion: 'v2' }), NOW, PROMPT_VERSION)).toBe(false);
  });

  it('at 在未来时判过期', () => {
    expect(isFresh(entry({ at: NOW + 1000 }), NOW, PROMPT_VERSION)).toBe(false);
  });

  it('at 不是有限数字时判过期', () => {
    expect(isFresh(entry({ at: Number.NaN }), NOW, PROMPT_VERSION)).toBe(false);
    expect(isFresh(entry({ at: Number.POSITIVE_INFINITY }), NOW, PROMPT_VERSION)).toBe(false);
  });
});

describe('normalizeSettings', () => {
  it('{}、null、非对象都回落默认值', () => {
    const defaults = defaultSettings();

    expect(normalizeSettings({})).toEqual(defaults);
    expect(normalizeSettings(null)).toEqual(defaults);
    expect(normalizeSettings(undefined)).toEqual(defaults);
    expect(normalizeSettings('settings')).toEqual(defaults);
  });

  it('默认值合法：baseURL 非空、sidebarEnabled 为 true', () => {
    const defaults = normalizeSettings({});

    expect(defaults.baseURL).toBe(DEFAULT_BASE_URL);
    expect(defaults.baseURL.length).toBeGreaterThan(0);
    expect(defaults.model).toBe(DEFAULT_MODEL);
    expect(defaults.sidebarEnabled).toBe(true);
    expect(defaults.apiKey).toBe('');
    expect(defaults).not.toHaveProperty('downloadOnShare');
  });

  it('字段类型错误时逐项回落，不污染其他字段', () => {
    const normalized = normalizeSettings({
      baseURL: 42,
      model: '',
      apiKey: 123,
      sidebarEnabled: 'yes',
    });

    expect(normalized).toEqual(defaultSettings());
  });

  it('历史设置里的 downloadOnShare 与未知字段被丢弃', () => {
    const normalized = normalizeSettings({
      ...defaultSettings(),
      downloadOnShare: true,
      extra: 'legacy',
    });

    expect(normalized).toEqual(defaultSettings());
    expect(normalized).not.toHaveProperty('downloadOnShare');
  });

  it('合法值原样保留（去除首尾空白）', () => {
    const raw: Settings = {
      baseURL: '  https://example.com/v1  ',
      model: ' model-x ',
      apiKey: 'sk-test',
      sidebarEnabled: false,
    };

    expect(normalizeSettings(raw)).toEqual({
      baseURL: 'https://example.com/v1',
      model: 'model-x',
      apiKey: 'sk-test',
      sidebarEnabled: false,
    });
  });
});

describe('settings 存取（内存 KeyValueStore）', () => {
  it('writeSettings/readSettings 往返一致', async () => {
    const { store } = createMemoryStore();
    const settings: Settings = {
      baseURL: 'https://example.com/v1',
      model: 'model-x',
      apiKey: 'sk-test',
      sidebarEnabled: false,
    };

    await writeSettings(store, settings);

    expect(await readSettings(store)).toEqual(settings);
  });

  it('空存储读到默认设置', async () => {
    const { store } = createMemoryStore();

    expect(await readSettings(store)).toEqual(defaultSettings());
  });

  it('存储里的设置是脏数据时读到默认设置', async () => {
    const { store } = createMemoryStore({ [STORAGE_SETTINGS_KEY]: 'garbage' });

    expect(await readSettings(store)).toEqual(defaultSettings());
  });

  it('设置键固定在 wae.settings 下', async () => {
    const { store, data } = createMemoryStore();

    await writeSettings(store, defaultSettings());

    expect([...data.keys()]).toEqual([STORAGE_SETTINGS_KEY]);
  });
});

describe('缓存存取（内存 KeyValueStore）', () => {
  it('writeCacheEntry/readCacheEntry 往返一致', async () => {
    const { store, data } = createMemoryStore();
    const value = entry({ summary: '缓存里的摘要', at: NOW });

    await writeCacheEntry(store, 'abcd1234', value);

    expect([...data.keys()]).toEqual([cacheStorageKey('abcd1234')]);
    expect(await readCacheEntry(store, 'abcd1234')).toEqual(value);
  });

  it('脏数据返回 null', async () => {
    const { store } = createMemoryStore({
      [cacheStorageKey('missing')]: undefined,
      [cacheStorageKey('string')]: 'not-an-entry',
      [cacheStorageKey('bad-summary')]: { summary: 1, at: NOW },
      [cacheStorageKey('bad-at')]: { summary: '摘要', at: 'now' },
    });

    expect(await readCacheEntry(store, 'missing')).toBeNull();
    expect(await readCacheEntry(store, 'string')).toBeNull();
    expect(await readCacheEntry(store, 'bad-summary')).toBeNull();
    expect(await readCacheEntry(store, 'bad-at')).toBeNull();
  });

  it('缺失条目的可选字段回落为空串', async () => {
    const { store } = createMemoryStore({
      [cacheStorageKey('partial')]: { summary: '只有摘要', at: NOW },
    });

    expect(await readCacheEntry(store, 'partial')).toEqual({
      summary: '只有摘要',
      model: '',
      promptVersion: '',
      at: NOW,
    });
  });

  it('clearExpiredCache 只删除过期、版本不符与脏数据', async () => {
    const freshKey = cacheStorageKey('fresh');
    const expiredKey = cacheStorageKey('expired');
    const versionKey = cacheStorageKey('old-version');
    const dirtyKey = cacheStorageKey('dirty');

    const { store, data } = createMemoryStore({
      [freshKey]: entry({ at: NOW - HOUR }),
      [expiredKey]: entry({ at: NOW - CACHE_TTL_MS - HOUR }),
      [versionKey]: entry({ at: NOW - HOUR, promptVersion: 'v0' }),
      [dirtyKey]: 'garbage',
      [STORAGE_SETTINGS_KEY]: defaultSettings(),
      unrelated: 'keep-me',
    });

    await clearExpiredCache(store, NOW, PROMPT_VERSION);

    expect([...data.keys()].sort()).toEqual([freshKey, STORAGE_SETTINGS_KEY, 'unrelated'].sort());
    expect(data.has(expiredKey)).toBe(false);
    expect(data.has(versionKey)).toBe(false);
    expect(data.has(dirtyKey)).toBe(false);
  });

  it('优先走 getAll：只删过期/版本不符/脏数据，不删设置键（回归）', async () => {
    const freshKey = cacheStorageKey('fresh');
    const expiredKey = cacheStorageKey('expired');
    const versionKey = cacheStorageKey('old-version');
    const dirtyKey = cacheStorageKey('dirty');

    const { store, data } = createMemoryStore({
      [freshKey]: entry({ at: NOW - HOUR }),
      [expiredKey]: entry({ at: NOW - CACHE_TTL_MS - HOUR }),
      [versionKey]: entry({ at: NOW - HOUR, promptVersion: 'v0' }),
      [dirtyKey]: 'garbage',
      [STORAGE_SETTINGS_KEY]: defaultSettings(),
    });

    const getSpy = vi.fn(store.get);
    const getAllSpy = vi.fn(store.getAll as () => Promise<Record<string, unknown>>);
    const storeWithSpies: KeyValueStore = {
      get: getSpy,
      set: store.set,
      remove: store.remove,
      getAll: getAllSpy,
    };

    await clearExpiredCache(storeWithSpies, NOW, PROMPT_VERSION);

    expect(getAllSpy).toHaveBeenCalledTimes(1);
    expect(getSpy).not.toHaveBeenCalled();
    expect([...data.keys()].sort()).toEqual([freshKey, STORAGE_SETTINGS_KEY].sort());
    expect(data.has(expiredKey)).toBe(false);
    expect(data.has(versionKey)).toBe(false);
    expect(data.has(dirtyKey)).toBe(false);
  });

  it('fake 没有 getAll 时回退前缀 get，清理逻辑仍生效（回归）', async () => {
    const freshKey = cacheStorageKey('fresh');
    const expiredKey = cacheStorageKey('expired');
    const versionKey = cacheStorageKey('old-version');

    const { store, data } = createMemoryStore({
      [freshKey]: entry({ at: NOW - HOUR }),
      [expiredKey]: entry({ at: NOW - CACHE_TTL_MS - HOUR }),
      [versionKey]: entry({ at: NOW - HOUR, promptVersion: 'v0' }),
      [STORAGE_SETTINGS_KEY]: defaultSettings(),
    });
    const getSpy = vi.fn(store.get);
    const fallbackStore: KeyValueStore = { get: getSpy, set: store.set, remove: store.remove };
    expect(fallbackStore.getAll).toBeUndefined();

    await clearExpiredCache(fallbackStore, NOW, PROMPT_VERSION);

    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(getSpy).toHaveBeenCalledWith([STORAGE_CACHE_PREFIX]);
    expect([...data.keys()].sort()).toEqual([freshKey, STORAGE_SETTINGS_KEY].sort());
    expect(data.has(expiredKey)).toBe(false);
    expect(data.has(versionKey)).toBe(false);
  });

  it('没有过期项时不调用 remove', async () => {
    const { store } = createMemoryStore({ [cacheStorageKey('fresh')]: entry({ at: NOW - HOUR }) });
    const remove = async (keys: string[]) => {
      removeCalls.push(keys);
      return store.remove(keys);
    };
    const removeCalls: string[][] = [];
    const spyStore: KeyValueStore = { get: store.get, set: store.set, remove };

    await clearExpiredCache(spyStore, NOW, PROMPT_VERSION);

    expect(removeCalls).toEqual([]);
  });
});

describe('chromeStore.getAll', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('用 chrome.storage.local.get(null) 取全部键（回归）', async () => {
    const localGet = vi.fn(async () => ({ 'wae.cache.abc': entry({ at: NOW }), other: 1 }));
    vi.stubGlobal('chrome', { storage: { local: { get: localGet } } });

    const all = await chromeStore.getAll?.();

    expect(localGet).toHaveBeenCalledTimes(1);
    expect(localGet).toHaveBeenCalledWith(null);
    expect(all).toEqual({ 'wae.cache.abc': entry({ at: NOW }), other: 1 });
  });
});

describe('cacheStorageKey', () => {
  it('统一加 wae.cache. 前缀', () => {
    expect(cacheStorageKey('abcd')).toBe(`${STORAGE_CACHE_PREFIX}abcd`);
  });
});