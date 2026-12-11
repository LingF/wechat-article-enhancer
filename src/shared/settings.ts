/** 设置校验与脱敏。options 保存前必须过一遍，背景页信任边界也复用它。 */

import type { PublicSettings, Settings } from './types';

export interface ValidationResult {
  ok: boolean;
  message?: string;
}

const MODEL_PATTERN = /^[A-Za-z0-9._:\-/]{1,120}$/;

export function validateBaseUrl(value: string): ValidationResult {
  const trimmed = value.trim();
  if (!trimmed) return { ok: false, message: '模型地址不能为空。' };
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, message: '模型地址不是合法 URL。' };
  }
  if (url.protocol !== 'https:') return { ok: false, message: '模型地址必须是 https。' };
  if (url.username || url.password) return { ok: false, message: '模型地址不能包含账号密码。' };
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
    return { ok: false, message: '本地地址无法通过扩展 host 权限校验，请使用 https 域名。' };
  }
  return { ok: true };
}

export function validateModel(value: string): ValidationResult {
  if (!MODEL_PATTERN.test(value.trim())) {
    return { ok: false, message: '模型名只能包含字母、数字、. _ : - /。' };
  }
  return { ok: true };
}

export function originPatternFor(baseURL: string): string | null {
  try {
    const url = new URL(baseURL.trim());
    return `${url.protocol}//${url.host}/*`;
  } catch {
    return null;
  }
}

export function toPublicSettings(settings: Settings): PublicSettings {
  return {
    baseURL: settings.baseURL,
    model: settings.model,
    hasKey: settings.apiKey.length > 0,
    sidebarEnabled: settings.sidebarEnabled,
  };
}