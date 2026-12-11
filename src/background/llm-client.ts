/** 实际发起 LLM 请求（在 service worker 中执行，凭 host_permissions 免 CORS）。 */

import { LLM_TIMEOUT_MS } from '../shared/constants';
import { buildChatRequestBody, extractAssistantContent, parseSummaryPayload } from '../shared/contract';
import { fail } from '../shared/errors';
import type { Response } from '../shared/messages';

export interface SummaryRequestOptions {
  baseURL: string;
  apiKey: string;
  model: string;
  title: string;
  text: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface SummaryPayload {
  summary: string;
  truncated: boolean;
}

export function joinEndpoint(baseURL: string): string {
  const trimmed = baseURL.trim().replace(/\/+$/, '');
  if (trimmed.endsWith('/chat/completions')) return trimmed;
  return `${trimmed}/chat/completions`;
}

export async function requestSummary(options: SummaryRequestOptions): Promise<Response<SummaryPayload>> {
  const { baseURL, apiKey, model, title, text } = options;
  const timeoutMs = options.timeoutMs ?? LLM_TIMEOUT_MS;
  const doFetch = options.fetchImpl ?? fetch;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let aborted = false;
  const onAbort = () => {
    aborted = true;
  };
  controller.signal.addEventListener('abort', onAbort, { once: true });

  let httpResponse: Response_HTTP;
  try {
    httpResponse = (await doFetch(joinEndpoint(baseURL), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(buildChatRequestBody(model, title, text)),
      signal: controller.signal,
    })) as Response_HTTP;
  } catch {
    return fail(aborted ? 'E_TIMEOUT' : 'E_NETWORK');
  } finally {
    clearTimeout(timer);
    controller.signal.removeEventListener('abort', onAbort);
  }

  if (!httpResponse.ok) {
    return fail(
      httpResponse.status === 401 || httpResponse.status === 403
        ? 'E_UNAUTHORIZED'
        : httpResponse.status === 429
          ? 'E_RATE_LIMIT'
          : httpResponse.status >= 500
            ? 'E_SERVER'
            : 'E_UNKNOWN',
    );
  }

  let payload: unknown;
  try {
    payload = await httpResponse.json();
  } catch {
    return fail('E_BAD_JSON', '模型服务返回的内容不是合法 JSON。');
  }

  const content = extractAssistantContent(payload);
  if (!content) return fail('E_BAD_JSON', '模型响应中没有可用的文本内容。');

  const parsed = parseSummaryPayload(content);
  if (!parsed.ok) {
    return fail(
      'E_BAD_JSON',
      parsed.reason === 'empty' ? '模型返回了空的摘要。' : '模型返回的内容不是预期的 {"summary": "..."} 结构。',
    );
  }

  return { ok: true, data: { summary: parsed.summary, truncated: parsed.truncated } };
}

/** 仅用于类型标注 fetch 返回值的窄接口，避免与消息协议里的 Response 冲突。 */
interface Response_HTTP {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}