/**
 * LLM 请求/响应契约（纯函数，可在 jsdom 下无网络测试）。
 * 设计前提：模型只输出 {"summary": string}，任何偏离都算失败。
 */

import { LLM_MAX_TOKENS, LLM_TEMPERATURE, SUMMARY_MAX_CHARS } from './constants';
import { buildUserPrompt } from './prompt';

export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

export interface ChatRequestBody {
  model: string;
  messages: ChatMessage[];
  temperature: number;
  max_tokens: number;
  response_format: { type: 'json_object' };
  stream: false;
}

export function buildChatRequestBody(model: string, title: string, text: string): ChatRequestBody {
  return {
    model,
    messages: [
      {
        role: 'system',
        content:
          '你是中文编辑。只输出一个 JSON 对象，形如 {"summary": "..."}，不要输出任何解释、代码块或额外字段。',
      },
      { role: 'user', content: buildUserPrompt(title, text) },
    ],
    temperature: LLM_TEMPERATURE,
    max_tokens: LLM_MAX_TOKENS,
    response_format: { type: 'json_object' },
    stream: false,
  };
}

/** 从 /chat/completions 响应体中取出 assistant 文本；结构不符返回 null。 */
export function extractAssistantContent(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const first = choices[0] as { message?: { content?: unknown } };
  const content = first?.message?.content;
  return typeof content === 'string' && content.trim().length > 0 ? content : null;
}

/** 去掉可能存在的 ```json 围栏（只剥一层，不猜内容）。 */
export function stripCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i.exec(trimmed);
  return match ? match[1].trim() : trimmed;
}

export type ParsedSummary =
  | { ok: true; summary: string; truncated: boolean }
  | { ok: false; reason: 'not-json' | 'bad-shape' | 'empty' };

/** 解析模型输出为 summary；任何结构不符都是失败，不做猜测修复。 */
export function parseSummaryPayload(raw: string): ParsedSummary {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripCodeFence(raw));
  } catch {
    return { ok: false, reason: 'not-json' };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, reason: 'bad-shape' };
  }
  const value = (parsed as { summary?: unknown }).summary;
  if (typeof value !== 'string') return { ok: false, reason: 'bad-shape' };
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length === 0) return { ok: false, reason: 'empty' };
  const limited = enforceCharLimit(normalized, SUMMARY_MAX_CHARS);
  return { ok: true, summary: limited.text, truncated: limited.truncated };
}

const SENTENCE_END = /[。！？；!?;]/;

/** 按 Unicode 码点限制长度；超长时优先截到最近句末，找不到则硬截。 */
export function enforceCharLimit(text: string, limit: number): { text: string; truncated: boolean } {
  const chars = Array.from(text);
  if (chars.length <= limit) return { text, truncated: false };
  const head = chars.slice(0, limit).join('');
  for (let i = head.length - 1; i >= Math.floor(limit * 0.6); i -= 1) {
    if (SENTENCE_END.test(head[i])) {
      return { text: head.slice(0, i + 1), truncated: true };
    }
  }
  return { text: head, truncated: true };
}

/** 统计字符数（按码点，含标点），供 UI 与测试使用。 */
export function charCount(text: string): number {
  return Array.from(text).length;
}