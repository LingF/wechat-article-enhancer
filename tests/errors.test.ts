import { describe, expect, it } from 'vitest';

import {
  ERROR_TEXT,
  errorText,
  fail,
  isRetryable,
  mapHttpStatus,
  type ErrorCode,
} from '@/shared/errors';

describe('mapHttpStatus', () => {
  it.each([
    [401, 'E_UNAUTHORIZED'],
    [403, 'E_UNAUTHORIZED'],
    [429, 'E_RATE_LIMIT'],
    [500, 'E_SERVER'],
    [502, 'E_SERVER'],
    [503, 'E_SERVER'],
    [404, 'E_UNKNOWN'],
    [400, 'E_UNKNOWN'],
    [200, 'E_UNKNOWN'],
  ] as const)('%i → %s', (status, code) => {
    expect(mapHttpStatus(status)).toBe(code);
  });
});

describe('isRetryable', () => {
  it.each(['E_NO_KEY', 'E_PERMISSION', 'E_UNAUTHORIZED', 'E_VALIDATION'] as const)(
    '%s 不可重试（必须先改配置）',
    (code) => {
      expect(isRetryable(code)).toBe(false);
    },
  );

  it.each([
    'E_RATE_LIMIT',
    'E_SERVER',
    'E_TIMEOUT',
    'E_NETWORK',
    'E_BAD_JSON',
    'E_NO_CONTENT',
    'E_STORAGE',
    'E_RENDER',
    'E_BAD_SENDER',
    'E_UNKNOWN',
  ] as const)('%s 可重试', (code) => {
    expect(isRetryable(code)).toBe(true);
  });
});

describe('fail', () => {
  it('返回 ok:false 与标准文案', () => {
    expect(fail('E_NO_KEY')).toEqual({
      ok: false,
      error: { code: 'E_NO_KEY', message: ERROR_TEXT.E_NO_KEY },
    });
  });

  it('每个错误码都有文案且 fail 使用对应文案', () => {
    for (const code of Object.keys(ERROR_TEXT) as ErrorCode[]) {
      expect(ERROR_TEXT[code].length).toBeGreaterThan(0);
      expect(fail(code).error).toEqual({ code, message: ERROR_TEXT[code] });
    }
  });

  it('允许覆盖文案', () => {
    expect(fail('E_VALIDATION', '自定义说明')).toEqual({
      ok: false,
      error: { code: 'E_VALIDATION', message: '自定义说明' },
    });
  });
});

describe('errorText', () => {
  it('未知错误码回落到 E_UNKNOWN 文案', () => {
    expect(errorText('E_SERVER')).toBe(ERROR_TEXT.E_SERVER);
    expect(errorText('E_NOT_A_REAL_CODE' as ErrorCode)).toBe(ERROR_TEXT.E_UNKNOWN);
  });
});