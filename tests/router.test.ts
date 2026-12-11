import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { handleMessage } from '@/background/router';
import { cacheStorageKey } from '@/shared/cache';
import {
  DEFAULT_BASE_URL,
  DEFAULT_MODEL,
  PROMPT_VERSION,
  STORAGE_SETTINGS_KEY,
} from '@/shared/constants';
import { ERROR_TEXT } from '@/shared/errors';
import { MSG } from '@/shared/messages';
import { cacheKey } from '@/shared/url';
import { createMemoryStore, type MemoryStore } from './helpers/memory-store';

const NOW = 1_700_000_000_000;

let memory: MemoryStore;
let openOptionsPage: ReturnType<typeof vi.fn>;

beforeEach(() => {
  memory = createMemoryStore();
  openOptionsPage = vi.fn(async () => undefined);
  vi.stubGlobal('chrome', {
    runtime: { id: 'test-extension-id', openOptionsPage },
    storage: {
      local: {
        get: (keys: string[]) => memory.store.get(keys),
        set: (items: Record<string, unknown>) => memory.store.set(items),
        remove: (keys: string[]) => memory.store.remove(keys),
      },
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function seedSettings(patch: Record<string, unknown>): void {
  memory.data.set(STORAGE_SETTINGS_KEY, {
    baseURL: DEFAULT_BASE_URL,
    model: DEFAULT_MODEL,
    apiKey: 'sk-seed-key',
    sidebarEnabled: true,
    ...patch,
  });
}

describe('handleMessage: 基础路由', () => {
  it('PING 返回 pong 与注入的时间戳', async () => {
    const response = await handleMessage({ type: MSG.PING }, undefined, 1234);

    expect(response).toEqual({ ok: true, data: { pong: true, at: 1234 } });
  });

  it('非对象消息返回 undefined', async () => {
    expect(await handleMessage(null)).toBeUndefined();
    expect(await handleMessage('WAE_PING')).toBeUndefined();
    expect(await handleMessage(42)).toBeUndefined();
  });

  it('未知类型返回 undefined', async () => {
    expect(await handleMessage({ type: 'WAE_NOT_A_REAL_MESSAGE' })).toBeUndefined();
  });

  it('来源扩展 id 不匹配时拒绝', async () => {
    const response = await handleMessage(
      { type: MSG.PING },
      { id: 'other-extension' } as chrome.runtime.MessageSender,
      1234,
    );

    expect(response).toEqual({ ok: false, error: { code: 'E_BAD_SENDER', message: ERROR_TEXT.E_BAD_SENDER } });
  });

  it('OPEN_OPTIONS 调用 chrome.runtime.openOptionsPage', async () => {
    const response = await handleMessage({ type: MSG.OPEN_OPTIONS }, undefined, NOW);

    expect(response).toEqual({ ok: true, data: { opened: true } });
    expect(openOptionsPage).toHaveBeenCalledTimes(1);
  });
});

describe('handleMessage: 设置读写', () => {
  it('未保存过设置时返回默认值的脱敏结果', async () => {
    const response = await handleMessage({ type: MSG.GET_SETTINGS }, undefined, NOW);

    expect(response).toEqual({
      ok: true,
      data: {
        baseURL: DEFAULT_BASE_URL,
        model: DEFAULT_MODEL,
        hasKey: false,
        sidebarEnabled: true,
      },
    });
    if (!response || !response.ok) throw new Error('GET_SETTINGS 应返回成功响应');
    expect(response.data).not.toHaveProperty('downloadOnShare');
  });

  it('http:// 地址被拒为 E_VALIDATION 且不写入存储', async () => {
    const response = await handleMessage(
      {
        type: MSG.SAVE_SETTINGS,
        patch: { baseURL: 'http://example.com/v1', model: 'model-x' },
      },
      undefined,
      NOW,
    );

    expect(response).toMatchObject({ ok: false, error: { code: 'E_VALIDATION' } });
    expect(memory.data.has(STORAGE_SETTINGS_KEY)).toBe(false);
  });

  it('模型名不合法时被拒为 E_VALIDATION', async () => {
    const response = await handleMessage(
      {
        type: MSG.SAVE_SETTINGS,
        patch: { baseURL: 'https://example.com/v1', model: '中文模型' },
      },
      undefined,
      NOW,
    );

    expect(response).toMatchObject({ ok: false, error: { code: 'E_VALIDATION' } });
  });

  it('合法保存后 GET_SETTINGS 返回 hasKey 且不含 apiKey 明文', async () => {
    const saved = await handleMessage(
      {
        type: MSG.SAVE_SETTINGS,
        patch: {
          baseURL: 'https://example.com/v1',
          model: 'model-x',
          apiKey: 'sk-route-test',
          sidebarEnabled: false,
        },
      },
      undefined,
      NOW,
    );

    expect(saved).toEqual({
      ok: true,
      data: {
        baseURL: 'https://example.com/v1',
        model: 'model-x',
        hasKey: true,
        sidebarEnabled: false,
      },
    });

    const fetched = await handleMessage({ type: MSG.GET_SETTINGS }, undefined, NOW);
    expect(fetched).toEqual({
      ok: true,
      data: {
        baseURL: 'https://example.com/v1',
        model: 'model-x',
        hasKey: true,
        sidebarEnabled: false,
      },
    });
    if (!fetched || !fetched.ok) throw new Error('GET_SETTINGS 应返回成功响应');
    const publicData = fetched.data as Record<string, unknown>;
    expect('apiKey' in publicData).toBe(false);
    expect(JSON.stringify(fetched)).not.toContain('sk-route-test');
  });

  it('sidebarEnabled 可保存，省略时保留旧值；历史 downloadOnShare 被忽略', async () => {
    const base = { baseURL: 'https://example.com/v1', model: 'model-x' };

    const disabled = await handleMessage(
      {
        type: MSG.SAVE_SETTINGS,
        patch: { ...base, sidebarEnabled: false, downloadOnShare: true },
      },
      undefined,
      NOW,
    );
    expect(disabled).toEqual({
      ok: true,
      data: {
        baseURL: 'https://example.com/v1',
        model: 'model-x',
        hasKey: false,
        sidebarEnabled: false,
      },
    });
    if (!disabled || !disabled.ok) throw new Error('SAVE_SETTINGS 应返回成功响应');
    expect(disabled.data).not.toHaveProperty('downloadOnShare');
    expect(memory.data.get(STORAGE_SETTINGS_KEY)).toEqual({
      baseURL: 'https://example.com/v1',
      model: 'model-x',
      apiKey: '',
      sidebarEnabled: false,
    });

    const kept = await handleMessage(
      { type: MSG.SAVE_SETTINGS, patch: base },
      undefined,
      NOW,
    );
    expect(kept).toMatchObject({ ok: true, data: { sidebarEnabled: false } });

    const fetched = await handleMessage({ type: MSG.GET_SETTINGS }, undefined, NOW);
    expect(fetched).toMatchObject({ ok: true, data: { sidebarEnabled: false } });
    if (!fetched || !fetched.ok) throw new Error('GET_SETTINGS 应返回成功响应');
    expect(fetched.data).not.toHaveProperty('downloadOnShare');
  });

  it('省略 apiKey 时保留原 key，传 null 时清除', async () => {
    seedSettings({ apiKey: 'sk-existing' });

    const kept = await handleMessage(
      { type: MSG.SAVE_SETTINGS, patch: { baseURL: 'https://a.com/v1', model: 'model-x' } },
      undefined,
      NOW,
    );
    expect(kept).toMatchObject({ ok: true, data: { hasKey: true } });

    const cleared = await handleMessage(
      {
        type: MSG.SAVE_SETTINGS,
        patch: { baseURL: 'https://a.com/v1', model: 'model-x', apiKey: null },
      },
      undefined,
      NOW,
    );
    expect(cleared).toMatchObject({ ok: true, data: { hasKey: false } });
  });

  it('patch 缺失或不是对象时返回 E_VALIDATION', async () => {
    expect(await handleMessage({ type: MSG.SAVE_SETTINGS }, undefined, NOW)).toEqual({
      ok: false,
      error: { code: 'E_VALIDATION', message: ERROR_TEXT.E_VALIDATION },
    });
    expect(await handleMessage({ type: MSG.SAVE_SETTINGS, patch: null }, undefined, NOW)).toEqual({
      ok: false,
      error: { code: 'E_VALIDATION', message: ERROR_TEXT.E_VALIDATION },
    });
  });
});

describe('handleMessage: GENERATE_SUMMARY', () => {
  const url = 'https://mp.weixin.qq.com/s/abc?utm_source=朋友圈';

  it('命中新鲜缓存时直接返回 cached:true，不发网络请求', async () => {
    seedSettings({ apiKey: 'sk-test', model: DEFAULT_MODEL });
    const hashed = cacheKey(url, DEFAULT_MODEL, PROMPT_VERSION);
    memory.data.set(cacheStorageKey(hashed), {
      summary: '缓存里的摘要',
      model: DEFAULT_MODEL,
      promptVersion: PROMPT_VERSION,
      at: NOW - 60_000,
    });
    const fetchMock = vi.fn(async () => {
      throw new Error('缓存命中时不应发起请求');
    });
    vi.stubGlobal('fetch', fetchMock);

    const response = await handleMessage(
      { type: MSG.GENERATE_SUMMARY, url, text: '正文内容', title: '标题' },
      undefined,
      NOW,
    );

    expect(response).toEqual({
      ok: true,
      data: {
        summary: '缓存里的摘要',
        cached: true,
        model: DEFAULT_MODEL,
        at: NOW - 60_000,
        truncated: false,
      },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('无 key 且无缓存时返回 E_NO_KEY，不发网络请求', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await handleMessage(
      { type: MSG.GENERATE_SUMMARY, url, text: '正文内容', title: '标题' },
      undefined,
      NOW,
    );

    expect(response).toEqual({ ok: false, error: { code: 'E_NO_KEY', message: ERROR_TEXT.E_NO_KEY } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('空 text 返回 E_NO_CONTENT，即使已配置 key', async () => {
    seedSettings({ apiKey: 'sk-test' });

    const response = await handleMessage(
      { type: MSG.GENERATE_SUMMARY, url, text: '   \n\t ', title: '标题' },
      undefined,
      NOW,
    );

    expect(response).toEqual({
      ok: false,
      error: { code: 'E_NO_CONTENT', message: ERROR_TEXT.E_NO_CONTENT },
    });
  });

  it('缓存已过期且无 key 时返回 E_NO_KEY', async () => {
    const hashed = cacheKey(url, DEFAULT_MODEL, PROMPT_VERSION);
    memory.data.set(cacheStorageKey(hashed), {
      summary: '过期摘要',
      model: DEFAULT_MODEL,
      promptVersion: PROMPT_VERSION,
      at: NOW - 25 * 60 * 60 * 1000,
    });

    const response = await handleMessage(
      { type: MSG.GENERATE_SUMMARY, url, text: '正文内容', title: '标题' },
      undefined,
      NOW,
    );

    expect(response).toMatchObject({ ok: false, error: { code: 'E_NO_KEY' } });
  });

  it('首次生成写入缓存，第二次命中缓存', async () => {
    seedSettings({ apiKey: 'sk-test', model: DEFAULT_MODEL });
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: '{"summary":"第一次生成的摘要"}' } }] }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const first = await handleMessage(
      { type: MSG.GENERATE_SUMMARY, url, text: '正文内容', title: '标题' },
      undefined,
      NOW,
    );

    expect(first).toEqual({
      ok: true,
      data: {
        summary: '第一次生成的摘要',
        cached: false,
        model: DEFAULT_MODEL,
        at: NOW,
        truncated: false,
      },
    });

    const hashed = cacheKey(url, DEFAULT_MODEL, PROMPT_VERSION);
    expect(memory.data.get(cacheStorageKey(hashed))).toEqual({
      summary: '第一次生成的摘要',
      model: DEFAULT_MODEL,
      promptVersion: PROMPT_VERSION,
      at: NOW,
    });

    const fetchAfterCache = vi.fn(async () => {
      throw new Error('第二次应命中缓存');
    });
    vi.stubGlobal('fetch', fetchAfterCache);

    const second = await handleMessage(
      { type: MSG.GENERATE_SUMMARY, url, text: '正文内容', title: '标题' },
      undefined,
      NOW + 5_000,
    );

    expect(second).toMatchObject({
      ok: true,
      data: { summary: '第一次生成的摘要', cached: true, at: NOW },
    });
    expect(fetchAfterCache).not.toHaveBeenCalled();
  });
});