import { describe, expect, it } from 'vitest';

import {
  originPatternFor,
  toPublicSettings,
  validateBaseUrl,
  validateModel,
} from '@/shared/settings';
import type { Settings } from '@/shared/types';

function valid(ok: boolean) {
  return { ok };
}

describe('validateBaseUrl', () => {
  it('空串与纯空白失败', () => {
    expect(validateBaseUrl('')).toMatchObject(valid(false));
    expect(validateBaseUrl('   ')).toMatchObject(valid(false));
  });

  it('不是合法 URL 时失败', () => {
    expect(validateBaseUrl('not-a-url')).toMatchObject(valid(false));
    expect(validateBaseUrl('example.com/v1')).toMatchObject(valid(false));
  });

  it('非 https 协议失败', () => {
    expect(validateBaseUrl('http://example.com/v1')).toMatchObject(valid(false));
    expect(validateBaseUrl('ftp://example.com/v1')).toMatchObject(valid(false));
  });

  it('https 地址通过（含路径）', () => {
    expect(validateBaseUrl('https://example.com/v1')).toEqual({ ok: true });
    expect(validateBaseUrl('  https://example.com/v1  ')).toEqual({ ok: true });
  });

  it('包含账号密码时失败', () => {
    expect(validateBaseUrl('https://user:pass@example.com/v1')).toMatchObject(valid(false));
    expect(validateBaseUrl('https://user@example.com/v1')).toMatchObject(valid(false));
  });

  it('localhost 与 127.0.0.1 失败', () => {
    expect(validateBaseUrl('https://localhost:8443/v1')).toMatchObject(valid(false));
    expect(validateBaseUrl('https://127.0.0.1/v1')).toMatchObject(valid(false));
  });

  it('失败时给出非空提示文案', () => {
    const result = validateBaseUrl('http://example.com/v1');

    expect(result.ok).toBe(false);
    expect(result.message).toBeTruthy();
  });
});

describe('validateModel', () => {
  it('默认模型名通过', () => {
    expect(validateModel('deepseek-v4.1-flash-1017')).toEqual({ ok: true });
  });

  it('允许字母数字与 . _ : - /', () => {
    expect(validateModel('gpt-4o:latest/v1_test')).toEqual({ ok: true });
  });

  it('含空格或中文失败', () => {
    expect(validateModel('deepseek v4')).toMatchObject(valid(false));
    expect(validateModel('深度求索模型')).toMatchObject(valid(false));
  });

  it('空串与超长名字失败', () => {
    expect(validateModel('')).toMatchObject(valid(false));
    expect(validateModel('a'.repeat(121))).toMatchObject(valid(false));
    expect(validateModel('a'.repeat(120))).toEqual({ ok: true });
  });
});

describe('originPatternFor', () => {
  it('把 baseURL 收敛成 origin + /* 的匹配模式', () => {
    expect(originPatternFor('https://a.com/v1')).toBe('https://a.com/*');
    expect(originPatternFor('https://a.com:8443/v1?x=1')).toBe('https://a.com:8443/*');
  });

  it('非法 URL 返回 null', () => {
    expect(originPatternFor('not-a-url')).toBeNull();
    expect(originPatternFor('')).toBeNull();
  });
});

describe('toPublicSettings', () => {
  const settings: Settings = {
    baseURL: 'https://example.com/v1',
    model: 'model-x',
    apiKey: 'sk-secret',
    sidebarEnabled: false,
  };

  it('不暴露 apiKey 明文，hasKey 反映已配置', () => {
    const publicSettings = toPublicSettings(settings);

    expect(publicSettings).toEqual({
      baseURL: 'https://example.com/v1',
      model: 'model-x',
      hasKey: true,
      sidebarEnabled: false,
    });
    expect('apiKey' in publicSettings).toBe(false);
    expect(publicSettings).not.toHaveProperty('downloadOnShare');
    expect(JSON.stringify(publicSettings)).not.toContain('sk-secret');
  });

  it('只输出白名单字段，历史/未知字段不会透传', () => {
    const legacy = { ...settings, downloadOnShare: true } as unknown as Settings;
    const publicSettings = toPublicSettings(legacy);

    expect(publicSettings).not.toHaveProperty('downloadOnShare');
    expect(Object.keys(publicSettings).sort()).toEqual([
      'baseURL',
      'hasKey',
      'model',
      'sidebarEnabled',
    ]);
  });

  it('空 key 时 hasKey 为 false', () => {
    expect(toPublicSettings({ ...settings, apiKey: '' })).toMatchObject({ hasKey: false });
  });
});