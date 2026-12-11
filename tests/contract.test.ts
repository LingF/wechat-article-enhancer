import { describe, expect, it } from 'vitest';

import {
  buildChatRequestBody,
  charCount,
  enforceCharLimit,
  extractAssistantContent,
  parseSummaryPayload,
  stripCodeFence,
} from '@/shared/contract';
import { LLM_MAX_TOKENS, LLM_TEMPERATURE, SUMMARY_MAX_CHARS } from '@/shared/constants';

describe('parseSummaryPayload', () => {
  it('合法 JSON 返回 summary', () => {
    expect(parseSummaryPayload('{"summary":"核心观点是专注。"}')).toEqual({
      ok: true,
      summary: '核心观点是专注。',
      truncated: false,
    });
  });

  it('剥掉一层 ```json 围栏后解析', () => {
    expect(parseSummaryPayload('```json\n{"summary":"围栏内容"}\n```')).toEqual({
      ok: true,
      summary: '围栏内容',
      truncated: false,
    });
  });

  it('纯文本不是 JSON', () => {
    expect(parseSummaryPayload('这是一段普通文本')).toEqual({ ok: false, reason: 'not-json' });
  });

  it('summary 类型不对时判 bad-shape', () => {
    expect(parseSummaryPayload('{"summary":123}')).toEqual({ ok: false, reason: 'bad-shape' });
    expect(parseSummaryPayload('{"other":"字段"}')).toEqual({ ok: false, reason: 'bad-shape' });
    expect(parseSummaryPayload('[]')).toEqual({ ok: false, reason: 'bad-shape' });
  });

  it('summary 只有空白时判 empty', () => {
    expect(parseSummaryPayload('{"summary":"   "}')).toEqual({ ok: false, reason: 'empty' });
  });

  it('超长 summary 截断并优先落在句末标点', () => {
    const raw = '甲'.repeat(70) + '。' + '乙'.repeat(40);
    const parsed = parseSummaryPayload(JSON.stringify({ summary: raw }));

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.truncated).toBe(true);
    expect(charCount(parsed.summary)).toBeLessThanOrEqual(SUMMARY_MAX_CHARS);
    expect(parsed.summary.endsWith('。')).toBe(true);
    expect(parsed.summary).toBe('甲'.repeat(70) + '。');
  });

  it('超长且没有句末标点时硬截到上限', () => {
    const parsed = parseSummaryPayload(JSON.stringify({ summary: '丙'.repeat(150) }));

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.truncated).toBe(true);
    expect(parsed.summary).toBe('丙'.repeat(SUMMARY_MAX_CHARS));
    expect(charCount(parsed.summary)).toBe(SUMMARY_MAX_CHARS);
  });
});

describe('stripCodeFence', () => {
  it('只剥一层围栏', () => {
    expect(stripCodeFence('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(stripCodeFence('```\n{"a":1}\n```')).toBe('{"a":1}');
    expect(stripCodeFence('  {"a":1}  ')).toBe('{"a":1}');
  });
});

describe('enforceCharLimit', () => {
  it('未超限时原样返回', () => {
    expect(enforceCharLimit('短句', 10)).toEqual({ text: '短句', truncated: false });
  });

  it('超限且 60% 之后有句末标点时截到该标点', () => {
    // limit=12，60% 位置是 7；句末标点位于第 11 个字符。
    expect(enforceCharLimit('一二三四五六七八九十。尾巴尾巴尾巴', 12)).toEqual({
      text: '一二三四五六七八九十。',
      truncated: true,
    });
  });

  it('句末标点早于 60% 位置时忽略，按上限硬截', () => {
    const text = '一二。' + '甲'.repeat(20);

    expect(enforceCharLimit(text, 10)).toEqual({ text: '一二。甲甲甲甲甲甲甲', truncated: true });
  });

  it('完全没有句末标点时硬截', () => {
    expect(enforceCharLimit('abcdefghijklmnop', 10)).toEqual({ text: 'abcdefghij', truncated: true });
  });
});

describe('extractAssistantContent', () => {
  it('取出第一条 choices 的 message.content', () => {
    expect(extractAssistantContent({ choices: [{ message: { content: 'x' } }] })).toBe('x');
  });

  it('空数组、缺字段、null 都返回 null', () => {
    expect(extractAssistantContent({ choices: [] })).toBeNull();
    expect(extractAssistantContent({})).toBeNull();
    expect(extractAssistantContent(null)).toBeNull();
    expect(extractAssistantContent('字符串')).toBeNull();
    expect(extractAssistantContent({ choices: [{ message: {} }] })).toBeNull();
    expect(extractAssistantContent({ choices: [{ message: { content: '   ' } }] })).toBeNull();
  });
});

describe('buildChatRequestBody', () => {
  it('包含 JSON 模式、非流式、温度、长度与两条消息', () => {
    const body = buildChatRequestBody('deepseek-v4.1-flash-1017', '文章标题', '文章正文');

    expect(body.model).toBe('deepseek-v4.1-flash-1017');
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.stream).toBe(false);
    expect(body.temperature).toBe(LLM_TEMPERATURE);
    expect(body.temperature).toBe(0.2);
    expect(body.max_tokens).toBe(LLM_MAX_TOKENS);
    expect(body.max_tokens).toBe(512);
    expect(body.messages).toHaveLength(2);
    expect(body.messages.map((message) => message.role)).toEqual(['system', 'user']);
    expect(body.messages[1].content).toContain('文章标题');
    expect(body.messages[1].content).toContain('文章正文');
    expect(body.messages[1].content).toContain('{"summary": "..."}');
  });

  it('system 提示词要求只输出 JSON 对象', () => {
    const body = buildChatRequestBody('m', 't', 'x');

    expect(body.messages[0].content).toContain('{"summary": "..."}');
    expect(body.messages[0].content).toContain('只输出一个 JSON 对象');
  });
});