/** 内容脚本 → 背景页的统一发送封装（补齐 lastError 与无响应两种情况）。 */

import { isResponse } from '../shared/messages';
import type { BackgroundRequest, Response } from '../shared/messages';

export async function sendToBackground<T>(message: BackgroundRequest): Promise<Response<T>> {
  try {
    const response: unknown = await chrome.runtime.sendMessage(message);
    if (isResponse(response)) return response as Response<T>;
    return { ok: false, error: { code: 'E_UNKNOWN', message: '背景页没有返回有效响应。' } };
  } catch (error) {
    return {
      ok: false,
      error: {
        code: 'E_UNKNOWN',
        message: error instanceof Error ? error.message : '与背景页通信失败。',
      },
    };
  }
}