/** 内容脚本 ↔ 背景页的消息协议（与扩展内既有风格保持一致）。 */

import type { PublicSettings, SummaryResult } from './types';
import type { ErrorBody } from './errors';

export const MSG = {
  /** options 读设置（含 hasKey） */
  GET_SETTINGS: 'WAE_GET_SETTINGS',
  /** options 保存设置（apiKey 缺省表示保留原值） */
  SAVE_SETTINGS: 'WAE_SAVE_SETTINGS',
  /** content 请求生成核心观点 */
  GENERATE_SUMMARY: 'WAE_GENERATE_SUMMARY',
  /** content 请求打开扩展设置页（内容脚本无法直接打开扩展页面） */
  OPEN_OPTIONS: 'WAE_OPEN_OPTIONS',
  PING: 'WAE_PING',
} as const;

export type MessageType = (typeof MSG)[keyof typeof MSG];

export type Response<T> = { ok: true; data: T } | { ok: false; error: ErrorBody };

export function ok<T>(data: T): Response<T> {
  return { ok: true, data };
}

export interface SaveSettingsPatch {
  baseURL: string;
  model: string;
  /** 空字符串或缺省表示保留原 key；null 表示清除。 */
  apiKey?: string | null;
  sidebarEnabled?: boolean;
}

export interface GetSettingsRequest {
  type: typeof MSG.GET_SETTINGS;
}

export interface SaveSettingsRequest {
  type: typeof MSG.SAVE_SETTINGS;
  patch: SaveSettingsPatch;
}



export interface GenerateSummaryRequest {
  type: typeof MSG.GENERATE_SUMMARY;
  /** 当前文章 URL（用于缓存键与二维码）。 */
  url: string;
  /** 已抽取并截断的正文纯文本。 */
  text: string;
  /** 文章标题（只用于提示词上下文）。 */
  title: string;
  /** 跳过缓存、强制重新生成（用户对上一版不满意时）。 */
  force?: boolean;
}

export interface PingRequest {
  type: typeof MSG.PING;
}

export interface OpenOptionsRequest {
  type: typeof MSG.OPEN_OPTIONS;
}

export type BackgroundRequest =
  | GetSettingsRequest
  | SaveSettingsRequest
  | GenerateSummaryRequest
  | OpenOptionsRequest
  | PingRequest;

export type GetSettingsData = PublicSettings;
export type SaveSettingsData = PublicSettings;
export type GenerateSummaryData = SummaryResult;
export type OpenOptionsData = { opened: true };
export type PingData = { pong: true; at: number };

export function isResponse(value: unknown): value is Response<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { ok?: unknown }).ok === 'boolean' &&
    ('data' in value || 'error' in value)
  );
}