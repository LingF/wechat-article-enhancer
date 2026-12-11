/** background service worker 入口：消息路由 + 图标点击打开设置页 + 过期缓存清理。 */

import { PROMPT_VERSION } from '../shared/constants';
import { chromeStore, clearExpiredCache } from '../shared/cache';
import { handleMessage } from './router';

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  void handleMessage(message, sender)
    .then((response) => {
      if (response !== undefined) sendResponse(response);
      else sendResponse(undefined);
    })
    .catch((error: unknown) => {
      sendResponse({
        ok: false,
        error: { code: 'E_UNKNOWN', message: error instanceof Error ? error.message : '背景页处理失败' },
      });
    });
  // 保持消息通道打开，等待异步 sendResponse。
  return true;
});

chrome.action.onClicked.addListener(() => {
  void chrome.runtime.openOptionsPage();
});

chrome.runtime.onInstalled.addListener(() => {
  void clearExpiredCache(chromeStore, Date.now(), PROMPT_VERSION);
});

chrome.runtime.onStartup.addListener(() => {
  void clearExpiredCache(chromeStore, Date.now(), PROMPT_VERSION);
});