/** 提示词构造。修改内容必须同步 PROMPT_VERSION，否则旧缓存不会失效。 */

import { BODY_TEXT_LIMIT, PROMPT_VERSION, SUMMARY_MAX_CHARS } from './constants';

export { PROMPT_VERSION };

export function buildUserPrompt(title: string, text: string): string {
  const body = Array.from(text).slice(0, BODY_TEXT_LIMIT).join('');
  return [
    `文章标题：${title}`,
    '',
    '文章正文：',
    body,
    '',
    `请用不超过 ${SUMMARY_MAX_CHARS} 个汉字概括这篇文章的核心观点，直接给结论，不要复述标题，不要使用「本文」「这篇文章」开头。`,
    `只输出 JSON：{"summary": "..."}`,
  ].join('\n');
}