import { describe, expect, it, vi } from 'vitest';

import { joinEndpoint, requestSummary, type SummaryRequestOptions } from '@/background/llm-client';
import { ERROR_TEXT } from '@/shared/errors';

interface FakeHttpResponse {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}

function jsonResponse(body: unknown, status = 200): FakeHttpResponse {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

const baseOptions = {
  baseURL: 'https://a.com/v1',
  apiKey: 'sk-test-key',
  model: 'model-x',
  title: '文章标题',
  text: '文章正文内容',
} satisfies Omit<SummaryRequestOptions, 'fetchImpl'>;

describe('joinEndpoint', () => {
  it('补全 /chat/completions', () => {
    expect(joinEndpoint('https://a.com/v1')).toBe('https://a.com/v1/chat/completions');
  });

  it('结尾斜杠不产生双斜杠', () => {
    expect(joinEndpoint('https://a.com/v1/')).toBe('https://a.com/v1/chat/completions');
    expect(joinEndpoint('https://a.com/v1///')).toBe('https://a.com/v1/chat/completions');
    expect(joinEndpoint('  https://a.com/v1  ')).toBe('https://a.com/v1/chat/completions');
  });

  it('已带 /chat/completions 时不重复拼接', () => {
    expect(joinEndpoint('https://a.com/v1/chat/completions')).toBe(
      'https://a.com/v1/chat/completions',
    );
    expect(joinEndpoint('https://a.com/v1/chat/completions/')).toBe(
      'https://a.com/v1/chat/completions',
    );
  });
});

describe('requestSummary', () => {
  it('200 + 合法 choices 返回摘要，并带上鉴权头与 JSON 请求体', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ choices: [{ message: { content: '{"summary":"核心观点"}' } }] }),
    );

    const result = await requestSummary({
      ...baseOptions,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result).toEqual({ ok: true, data: { summary: '核心观点', truncated: false } });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://a.com/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      'Content-Type': 'application/json',
      Authorization: 'Bearer sk-test-key',
    });

    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({
      model: 'model-x',
      temperature: 0.2,
      max_tokens: 512,
      stream: false,
      response_format: { type: 'json_object' },
    });
    expect(body.messages).toHaveLength(2);
    expect(body.messages[1].content).toContain('文章正文内容');
  });

  it('模型返回超长摘要时截断并标记 truncated', async () => {
    const longSummary = '甲'.repeat(150);
    const fetchMock = vi.fn(async () =>
      jsonResponse({ choices: [{ message: { content: JSON.stringify({ summary: longSummary }) } }] }),
    );

    const result = await requestSummary({
      ...baseOptions,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.truncated).toBe(true);
    expect(Array.from(result.data.summary)).toHaveLength(100);
    expect(result.data.summary).toBe('甲'.repeat(100));
  });

  it.each([
    [401, 'E_UNAUTHORIZED'],
    [403, 'E_UNAUTHORIZED'],
    [429, 'E_RATE_LIMIT'],
    [500, 'E_SERVER'],
    [503, 'E_SERVER'],
    [404, 'E_UNKNOWN'],
  ] as const)('HTTP %i → %s', async (status, code) => {
    const fetchMock = vi.fn(async () => jsonResponse({}, status));

    const result = await requestSummary({
      ...baseOptions,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result).toEqual({ ok: false, error: { code, message: ERROR_TEXT[code] } });
  });

  it('fetch 抛错（非超时）→ E_NETWORK', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });

    const result = await requestSummary({
      ...baseOptions,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result).toEqual({ ok: false, error: { code: 'E_NETWORK', message: ERROR_TEXT.E_NETWORK } });
  });

  it('响应体不是 JSON → E_BAD_JSON', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected token <');
      },
    }));

    const result = await requestSummary({
      ...baseOptions,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('E_BAD_JSON');
  });

  it('choices 缺失 → E_BAD_JSON', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ id: 'chatcmpl-1' }));

    const result = await requestSummary({
      ...baseOptions,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('E_BAD_JSON');
  });

  it('模型返回非 JSON 文本 → E_BAD_JSON', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ choices: [{ message: { content: '这不是 JSON' } }] }),
    );

    const result = await requestSummary({
      ...baseOptions,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('E_BAD_JSON');
  });

  it('超时：abort 信号触发后返回 E_TIMEOUT', async () => {
    const fetchMock = vi.fn(
      async (_url: string, init?: RequestInit) =>
        new Promise<never>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('Aborted')));
        }),
    );

    const result = await requestSummary({
      ...baseOptions,
      timeoutMs: 20,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result).toEqual({ ok: false, error: { code: 'E_TIMEOUT', message: ERROR_TEXT.E_TIMEOUT } });
  });
});