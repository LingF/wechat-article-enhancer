import { describe, expect, it } from 'vitest';

import { cacheKey, cacheKeyParts, fnv1a, normalizeUrl } from '@/shared/url';

describe('normalizeUrl', () => {
  it('去掉 hash', () => {
    expect(normalizeUrl('https://mp.weixin.qq.com/s/abc#wechat_redirect')).toBe(
      'https://mp.weixin.qq.com/s/abc',
    );
  });

  it('去掉 utm_*、from、scene 等追踪参数，保留其他参数', () => {
    const normalized = normalizeUrl(
      'https://mp.weixin.qq.com/s/abc?utm_source=朋友圈&utm_medium=social&from=timeline&scene=21&id=7&chksm=deadbeef#rd',
    );

    expect(normalized).toBe('https://mp.weixin.qq.com/s/abc?id=7');
  });

  it('参数按名字排序，同参数不同顺序得到同一结果', () => {
    const a = normalizeUrl('https://a.com/p?b=2&a=1');
    const b = normalizeUrl('https://a.com/p?a=1&b=2');

    expect(a).toBe(b);
    expect(a).toBe('https://a.com/p?a=1&b=2');
  });

  it('幂等：对已归一化的 URL 再归一化结果不变', () => {
    const once = normalizeUrl('https://a.com/p?z=26&utm_source=x&a=1#hash');

    expect(normalizeUrl(once)).toBe(once);
  });
});

describe('fnv1a', () => {
  it('输出 8 位十六进制且对同一输入稳定', () => {
    expect(fnv1a('wechat-article-enhancer')).toMatch(/^[0-9a-f]{8}$/);
    expect(fnv1a('same')).toBe(fnv1a('same'));
    expect(fnv1a('same')).not.toBe(fnv1a('different'));
  });
});

describe('cacheKey', () => {
  const url = 'https://mp.weixin.qq.com/s/abc?utm_source=朋友圈&id=7#rd';

  it('同一 URL 带不同追踪参数得到相同键', () => {
    const other = 'https://mp.weixin.qq.com/s/abc?from=timeline&id=7&scene=21';

    expect(cacheKey(url, 'model-a', 'v1')).toBe(cacheKey(other, 'model-a', 'v1'));
  });

  it('不同 model 得到不同键', () => {
    expect(cacheKey(url, 'model-a', 'v1')).not.toBe(cacheKey(url, 'model-b', 'v1'));
  });

  it('promptVersion 变化得到不同键', () => {
    expect(cacheKey(url, 'model-a', 'v1')).not.toBe(cacheKey(url, 'model-a', 'v2'));
  });

  it('键为固定长度的十六进制串且可复现', () => {
    const key = cacheKey(url, 'model-a', 'v1');

    expect(key).toMatch(/^[0-9a-f]{16}$/);
    expect(cacheKey(url, 'model-a', 'v1')).toBe(key);
  });

  it('cacheKeyParts 使用归一化 URL', () => {
    expect(cacheKeyParts('https://a.com/p?utm_source=x', 'm', 'v1')).toBe(
      'https://a.com/p\u0000m\u0000v1',
    );
  });
});