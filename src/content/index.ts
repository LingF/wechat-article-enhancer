/** 内容脚本入口：等正文 → 抽章节 → 挂载（章节不足时只挂分享入口）。 */

import { CONTENT_WAIT_MS, MIN_TOC_ITEMS } from '../shared/constants';
import { MSG } from '../shared/messages';
import type { PublicSettings } from '../shared/types';
import { sendToBackground } from './bridge';
import { mountArticlePanel } from './mount';
import { SEL, findArticleTitle, findAuthor, waitForContent } from './selectors';
import { extractToc, type TocEntry } from './toc';

void bootstrap();

async function bootstrap(): Promise<void> {
  // 只在顶层文档运行，避免 iframe 重复注入。
  if (window.top !== window) return;
  if (document.querySelector('[data-wae-root]')) return;

  const settingsResponse = await sendToBackground<PublicSettings>({ type: MSG.GET_SETTINGS });
  const settings = settingsResponse.ok ? settingsResponse.data : null;
  // 设置读不到时按默认开启处理：导航本身不依赖 LLM 配置。
  if (settings && !settings.sidebarEnabled) return;

  const contentRoot = await waitForContent(document, CONTENT_WAIT_MS);
  if (!contentRoot) return;

  // 公众号正文常由脚本二次渲染：首次提取不足 3 条时，等 DOM 稳定后重试一次，取条数更多的结果。
  let entries = extractToc(contentRoot);
  let liveRoot = contentRoot;
  if (entries.length < MIN_TOC_ITEMS) {
    const retried = await retryExtract(entries.length);
    if (retried.entries.length > entries.length) {
      entries = retried.entries;
      liveRoot = retried.root ?? liveRoot;
    }
  }

  const panelInput = {
    doc: document,
    contentRoot: liveRoot,
    title: findArticleTitle(document),
    author: findAuthor(document),
    url: location.href,
    entries,
    settings,
  };

  // 章节不足 3 条也挂载：不渲染目录，但「生成观点 / 分享图」入口始终可用。
  const handle = await mountArticlePanel(panelInput);
  if (handle && entries.length < MIN_TOC_ITEMS) {
    scheduleUpgrade(handle, panelInput, entries.length);
  }
}

/**
 * 慢网/懒加载下正文可能在挂载后才渲染出章节：
 * 后台每 1 秒复查一次（最多 8 次），一旦够 3 条就重建为目录面板。
 */
function scheduleUpgrade(
  handle: { destroy(): void },
  input: Parameters<typeof mountArticlePanel>[0],
  baseline: number,
): void {
  let attempts = 0;
  const timer = window.setInterval(() => {
    attempts += 1;
    const root = document.querySelector<HTMLElement>(SEL.content);
    const entries = root ? extractToc(root) : [];
    if (entries.length >= MIN_TOC_ITEMS && entries.length > baseline) {
      window.clearInterval(timer);
      handle.destroy();
      void mountArticlePanel({
        ...input,
        contentRoot: root ?? input.contentRoot,
        entries,
      });
      return;
    }
    if (attempts >= 8) window.clearInterval(timer);
  }, 1000);
}

/**
 * 公众号正文常被脚本整体替换（#js_content 节点会换新），
 * 因此重试时每次都重新查询节点，并监听 documentElement 而不是旧引用。
 * 最多等 3 秒，防抖 250ms 避免长页面频繁重算。
 */
function retryExtract(baseline: number): Promise<{ entries: TocEntry[]; root: HTMLElement | null }> {
  return new Promise((resolve) => {
    let settled = false;
    let debounce = 0;

    const currentRoot = () => document.querySelector<HTMLElement>(SEL.content);

    const finish = () => {
      if (settled) return;
      settled = true;
      observer.disconnect();
      clearTimeout(timer);
      clearTimeout(debounce);
      const root = currentRoot();
      resolve({ entries: root ? extractToc(root) : [], root });
    };

    const observer = new MutationObserver(() => {
      clearTimeout(debounce);
      debounce = window.setTimeout(() => {
        const root = currentRoot();
        if (root && extractToc(root).length > baseline) finish();
      }, 250);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    const timer = setTimeout(finish, 3000);
  });
}