/** 背景页消息路由：设置读写、LLM 摘要（含缓存）、PING。 */

import { PROMPT_VERSION, STORAGE_SETTINGS_KEY } from '../shared/constants';
import {
  chromeStore,
  isFresh,
  normalizeSettings,
  readCacheEntry,
  readSettings,
  writeCacheEntry,
  writeSettings,
} from '../shared/cache';
import { cacheKey } from '../shared/url';
import { errorText, fail } from '../shared/errors';
import { MSG, ok } from '../shared/messages';
import type {
  BackgroundRequest,
  GenerateSummaryData,
  GetSettingsData,
  PingData,
  Response,
  SaveSettingsData,
  SaveSettingsRequest,
} from '../shared/messages';
import { toPublicSettings, validateBaseUrl, validateModel } from '../shared/settings';
import { requestSummary } from './llm-client';

export function isTrustedSender(sender: chrome.runtime.MessageSender | undefined): boolean {
  if (!sender?.id) return true; // 非消息来源（内部调用）
  return sender.id === chrome.runtime.id;
}

export async function handleMessage(
  message: unknown,
  sender?: chrome.runtime.MessageSender,
  now: number = Date.now(),
): Promise<Response<unknown> | undefined> {
  if (typeof message !== 'object' || message === null) return undefined;
  const request = message as BackgroundRequest;
  if (!isTrustedSender(sender)) return fail('E_BAD_SENDER');

  switch (request.type) {
    case MSG.PING:
      return ok<PingData>({ pong: true, at: now });

    case MSG.GET_SETTINGS: {
      const settings = await readSettings(chromeStore);
      return ok<GetSettingsData>(toPublicSettings(settings));
    }

    case MSG.SAVE_SETTINGS:
      return saveSettings(request, now);

    case MSG.GENERATE_SUMMARY:
      return generateSummary(request, now);

    case MSG.OPEN_OPTIONS:
      await chrome.runtime.openOptionsPage();
      return ok({ opened: true });

    default:
      return undefined;
  }
}

async function saveSettings(request: SaveSettingsRequest, now: number): Promise<Response<SaveSettingsData>> {
  void now;
  const patch = request.patch;
  if (typeof patch !== 'object' || patch === null) return fail('E_VALIDATION');

  const urlCheck = validateBaseUrl(patch.baseURL);
  if (!urlCheck.ok) return fail('E_VALIDATION', urlCheck.message);
  const modelCheck = validateModel(patch.model);
  if (!modelCheck.ok) return fail('E_VALIDATION', modelCheck.message);

  const current = normalizeSettings((await chromeStore.get([STORAGE_SETTINGS_KEY]))[STORAGE_SETTINGS_KEY]);
  let apiKey = current.apiKey;
  if (patch.apiKey === null) apiKey = '';
  else if (typeof patch.apiKey === 'string' && patch.apiKey.trim().length > 0) apiKey = patch.apiKey.trim();

  const next = {
    baseURL: patch.baseURL.trim(),
    model: patch.model.trim(),
    apiKey,
    sidebarEnabled: typeof patch.sidebarEnabled === 'boolean' ? patch.sidebarEnabled : current.sidebarEnabled,
  };
  await writeSettings(chromeStore, next);
  return ok<SaveSettingsData>(toPublicSettings(next));
}

async function generateSummary(
  request: Extract<BackgroundRequest, { type: typeof MSG.GENERATE_SUMMARY }>,
  now: number,
): Promise<Response<GenerateSummaryData>> {
  const text = typeof request.text === 'string' ? request.text : '';
  if (!text.trim()) return fail('E_NO_CONTENT');

  const settings = await readSettings(chromeStore);
  const hashed = cacheKey(request.url, settings.model, PROMPT_VERSION);

  const cached = request.force ? null : await readCacheEntry(chromeStore, hashed);
  if (cached && isFresh(cached, now, PROMPT_VERSION)) {
    return ok<GenerateSummaryData>({
      summary: cached.summary,
      cached: true,
      model: cached.model,
      at: cached.at,
      truncated: false,
    });
  }

  if (!settings.apiKey) return fail('E_NO_KEY');

  const outcome = await requestSummary({
    baseURL: settings.baseURL,
    apiKey: settings.apiKey,
    model: settings.model,
    title: request.title,
    text,
  });
  if (!outcome.ok) return outcome;

  await writeCacheEntry(chromeStore, hashed, {
    summary: outcome.data.summary,
    model: settings.model,
    promptVersion: PROMPT_VERSION,
    at: now,
  });

  return ok<GenerateSummaryData>({
    summary: outcome.data.summary,
    cached: false,
    model: settings.model,
    at: now,
    truncated: outcome.data.truncated,
  });
}

export function describeFailure(code: Parameters<typeof errorText>[0], message?: string): string {
  return message ?? errorText(code);
}