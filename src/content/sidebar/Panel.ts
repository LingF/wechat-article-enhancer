/**
 * 侧边栏 UI：
 * - 有章节 → 右侧「目录」面板；无章节 → 右下角悬浮按钮。
 * - 头部两个入口：「图集」（文章插图 2 列网格）与「分享图」（LLM 核心观点海报）。
 * - 两者都从左侧滑入覆盖目录；点「← 返回」回到目录。
 * - 图片可放大查看；图集放大时支持左右切换。
 */

import { MIN_TOC_ITEMS, RENDER_TIMEOUT_MS, SHARE_HEIGHT, SHARE_WIDTH } from '../../shared/constants';
import { errorText, isRetryable } from '../../shared/errors';
import type { ErrorCode } from '../../shared/errors';
import { MSG } from '../../shared/messages';
import type { SummaryResult } from '../../shared/types';
import { copyPngToClipboard } from '../../share/clipboard';
import { canvasToBlob, downloadBlob, safeFilename } from '../../share/download';
import { animatedPosterSvg, rasterizePoster, withRenderTimeout } from '../../share/render-image';
import { sendToBackground } from '../bridge';
import { extractArticleImages } from '../extract-images';
import type { ArticleImage } from '../extract-images';
import { textForPrompt } from '../extract-text';
import { SEL } from '../selectors';
import { createScrollSpy, scrollToEntry } from '../scroll-spy';
import type { ScrollSpy } from '../scroll-spy';
import type { TocEntry } from '../toc';
import { el } from './dom';

export interface PanelOptions {
  host: HTMLElement;
  shadow: ShadowRoot;
  contentRoot: HTMLElement;
  title: string;
  author: string;
  url: string;
  entries: TocEntry[];
  settings: unknown;
}

export interface PanelHandle {
  destroy(): void;
  setCollapsed(collapsed: boolean): void;
  isCollapsed(): boolean;
  hasToc(): boolean;
}

type ViewMode = 'toc' | 'share' | 'gallery';

/** File System Access API 的最小形状（Chromium 专有，避免引入额外类型依赖）。 */
interface FileSystemDirectoryHandleLike {
  getFileHandle(name: string, options?: { create?: boolean }): Promise<{
    createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }>;
  }>;
}

const SVG = {
  picture:
    '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="14" rx="2.6"/><circle cx="8.6" cy="10" r="1.35"/><path d="M4.2 17.2l4.9-4.4 3.6 3 2.9-2.3 4.2 3.7"/></svg>',
  gallery:
    '<svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="7.5" height="7.5" rx="1.6"/><rect x="13" y="4.5" width="7.5" height="7.5" rx="1.6"/><rect x="3.5" y="13.5" width="7.5" height="7" rx="1.6"/><rect x="13" y="13.5" width="7.5" height="7" rx="1.6"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M14.5 5.5L8 12l6.5 6.5"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="8.5" y="8.5" width="11" height="11" rx="2.2"/><path d="M15.5 5.5H7a2 2 0 0 0-2 2v8.5"/></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M12 4v10.5"/><path d="M8.2 11l3.8 3.8L15.8 11"/><path d="M4.5 19.5h15"/></svg>',
  prev: '<svg viewBox="0 0 24 24"><path d="M14.5 5.5L8 12l6.5 6.5"/></svg>',
  refresh:
    '<svg viewBox="0 0 24 24"><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 5.5V10H15"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M9.5 5.5L16 12l-6.5 6.5"/></svg>',
} as const;

function icon(svg: string): Element {
  const holder = document.createElement('span');
  holder.innerHTML = svg;
  const node = holder.firstElementChild;
  if (!node) throw new Error('icon markup invalid');
  return node;
}

function iconButton(svg: string, label: string, className: string): HTMLButtonElement {
  const button = el('button', `wae-icon-btn ${className}`.trim());
  button.type = 'button';
  button.append(icon(svg), el('span', '', label));
  return button;
}

function labelOf(button: HTMLButtonElement): HTMLElement {
  const span = button.querySelector('span');
  if (!span) throw new Error('button label missing');
  return span as HTMLElement;
}

const EXPANDED_WIDTH = '264px';

/** 标题本身已带编号时不再叠加自动序号：一、/ 1. / 第X章 / (1) / 01 空格形式。 */
const OWN_NUMBERING =
  /^\s*([0-9]{1,2}\s*[.、．)）](?!\d)|[0-9]{1,2}\s+(?=[^\d年月日号个元次条人天周分秒%步张页种类项份套场轮句行段篇倍])|[一二三四五六七八九十百]+\s*[、.．]|第\s*[一二三四五六七八九十百0-9]+\s*[章节篇]|[（(]\s*[0-9一二三四五六七八九十]+[）)])/;

/** 一级（level <= 2）标题里超过一半自带编号时，说明作者已有自己的编号体系，不再叠加。 */
export function shouldAutoIndex(entries: Array<{ level: number; text: string }>): boolean {
  const top = entries.filter((entry) => entry.level <= 2);
  if (top.length < 2) return false;
  const numbered = top.filter((entry) => OWN_NUMBERING.test(entry.text)).length;
  return numbered * 2 < top.length;
}

export function createPanel(options: PanelOptions, initialCollapsed: boolean): PanelHandle {
  const { host, shadow, entries } = options;
  const hasToc = entries.length >= MIN_TOC_ITEMS;

  const wrap = el('div', hasToc ? 'wae-wrap' : 'wae-wrap wae-dock-mode');
  if (!hasToc) {
    host.style.top = 'auto';
    host.style.bottom = '24px';
    host.style.width = 'auto';
  }

  /* -------- 悬浮按钮（仅无章节模式） -------- */
  const dock = el('div', 'wae-dock');
  const dockGallery = hasToc ? null : iconButton(SVG.gallery, '图集', 'wae-dock-gallery');
  const dockShare = hasToc ? null : iconButton(SVG.picture, '分享', 'wae-dock-share');
  if (dockGallery && dockShare) dock.append(dockGallery, dockShare);

  /* -------- 面板 -------- */
  const panel = el('section', 'wae-panel');
  panel.dataset.view = 'toc';
  if (!hasToc) panel.hidden = true;

  const head = el('div', 'wae-head');
  const headTitle = el('span', 'wae-head-title', '目录');
  const backBtn = el('button', 'wae-back');
  backBtn.type = 'button';
  backBtn.append(icon(SVG.back), el('span', '', '返回'));

  const headActions = el('div', 'wae-head-actions wae-browse-actions');
  const galleryBtn = iconButton(SVG.gallery, '图集', 'wae-gallery-btn');
  const shareBtn = iconButton(SVG.picture, '分享', 'wae-share-btn');
  headActions.append(galleryBtn, shareBtn);

  // 图集态右上：张数 + 下载（把已生成的插图存到本地文件夹）
  const galleryActions = el('div', 'wae-head-actions wae-gallery-actions');
  const galleryCount = el('span', 'wae-gallery-count');
  const downloadAllBtn = iconButton(SVG.download, '下载', 'wae-download-all');
  galleryActions.append(galleryCount, downloadAllBtn);

  // 分享图态右上：重新生成观点（对上一版不满意）
  const shareHeadActions = el('div', 'wae-head-actions wae-share-actions');
  const regenerateBtn = iconButton(SVG.refresh, '重写', 'wae-regenerate');
  shareHeadActions.append(regenerateBtn);

  let toggle: HTMLButtonElement | null = null;
  if (hasToc) {
    toggle = el('button', 'wae-toggle', '收起');
    toggle.type = 'button';
    headActions.append(toggle);
  }

  head.append(headTitle, backBtn, headActions, galleryActions, shareHeadActions);

  const body = el('div', 'wae-body');

  let toc: HTMLElement | null = null;
  if (hasToc) {
    toc = el('nav', 'wae-toc');
    const autoIndex = shouldAutoIndex(entries);
    let sectionNo = 0;
    for (const entry of entries) {
      const link = el('a', 'wae-toc-item');
      link.href = '#';
      link.dataset.level = String(entry.level);
      if (entry.level <= 2) sectionNo += 1;
      if (autoIndex && entry.level <= 2) {
        link.append(
          el('span', 'wae-toc-num', String(sectionNo).padStart(2, '0')),
          el('span', 'wae-toc-text', entry.text),
        );
      } else {
        link.textContent = entry.text;
      }
      link.addEventListener('click', (event) => {
        event.preventDefault();
        scrollToEntry(entry.element);
      });
      toc.appendChild(link);
    }
    body.append(toc);
  }

  /* -------- 滑入舞台：分享图 / 图集 -------- */
  const stage = el('div', 'wae-stage');

  const sharePane = el('div', 'wae-pane wae-share-pane');
  const frame = el('button', 'wae-frame');
  frame.type = 'button';
  frame.setAttribute('aria-label', '放大查看分享图');
  const frameImg = el('img');
  frameImg.alt = '分享图';
  frame.append(frameImg);

  const shareActions = el('div', 'wae-image-actions');
  const copyBtn = iconButton(SVG.copy, '复制', 'wae-copy');
  const downloadBtn = iconButton(SVG.download, '下载', 'wae-download');
  shareActions.append(copyBtn, downloadBtn);
  sharePane.append(frame, shareActions);

  const galleryPane = el('div', 'wae-pane wae-gallery-pane');
  const galleryGrid = el('div', 'wae-gallery');
  galleryPane.append(galleryGrid);

  stage.append(sharePane, galleryPane);
  body.append(stage);

  const errorBox = el('div', 'wae-error');
  errorBox.hidden = true;

  panel.append(head, body, errorBox);
  wrap.append(dock, panel);
  shadow.appendChild(wrap);

  /* -------- 状态 -------- */
  let summary: SummaryResult | null = null;
  let poster: { blob: Blob; stillUrl: string; animatedUrl: string } | null = null;
  let gallery: ArticleImage[] | null = null;
  let galleryObserver: IntersectionObserver | null = null;
  let view: ViewMode = 'toc';
  let busy = false;
  let collapsed = initialCollapsed;
  let spy: ScrollSpy | null = null;
  let flashTimer = 0;
  let zoom: {
    images: ArticleImage[];
    index: number;
    overlay: HTMLElement;
    img: HTMLImageElement;
    prev: HTMLButtonElement;
    next: HTMLButtonElement;
    counter: HTMLElement;
  } | null = null;

  const hideError = () => {
    errorBox.hidden = true;
    errorBox.replaceChildren();
  };

  const showError = (code: ErrorCode, message?: string, retryAction?: () => void) => {
    errorBox.replaceChildren();
    errorBox.append(document.createTextNode(message || errorText(code)));
    const row = el('div', 'wae-error-actions');
    const action = el('button', 'wae-link', isRetryable(code) ? '重试' : '去设置');
    action.type = 'button';
    action.addEventListener('click', () => {
      if (isRetryable(code)) (retryAction ?? (() => void runShare(shareBtn)))();
      else void sendToBackground({ type: MSG.OPEN_OPTIONS });
    });
    row.appendChild(action);
    errorBox.append(row);
    errorBox.hidden = false;
    // 无章节模式下面板初始收起：出现错误时必须展开，否则用户看不到反馈。
    if (!hasToc) panel.hidden = false;
  };

  const resetPoster = () => {
    if (poster) {
      URL.revokeObjectURL(poster.stillUrl);
      URL.revokeObjectURL(poster.animatedUrl);
      poster = null;
    }
    frameImg.removeAttribute('src');
  };

  const setBusy = (value: boolean, target: HTMLButtonElement) => {
    for (const button of [shareBtn, dockShare].filter((item): item is HTMLButtonElement => item !== null)) {
      button.disabled = value;
      button.classList.toggle('wae-busy', value);
      labelOf(button).textContent = value ? '生成中' : '分享';
    }
    void target;
  };

  const flash = (button: HTMLButtonElement, text: string, restore: string) => {
    const label = labelOf(button);
    label.textContent = text;
    clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => {
      label.textContent = restore;
    }, 1600);
  };

  const applyCollapsed = (value: boolean) => {
    collapsed = value;
    if (!hasToc) return;
    panel.classList.toggle('wae-collapsed', value);
    if (toggle) toggle.textContent = value ? '展开' : '收起';
    host.style.width = value ? 'auto' : EXPANDED_WIDTH;
  };

  /* -------- 视图切换 -------- */
  const openView = (mode: Exclude<ViewMode, 'toc'>) => {
    // 折叠状态下面板主体是 display:none，舞台会得到 0 尺寸；先展开再滑入。
    if (collapsed) applyCollapsed(false);
    view = mode;
    if (mode === 'gallery') galleryCount.textContent = `${gallery?.length ?? 0} 张`;
    panel.hidden = false;
    panel.dataset.view = mode;
    // 先渲染一帧再切类，保证 transition 生效。
    requestAnimationFrame(() => {
      panel.classList.add('wae-image-mode');
      stage.classList.add('wae-visible');
    });
  };

  const closeView = () => {
    // 返回即停止动效（海报缓存保留，destroy 时才 revoke）。
    if (view === 'share') frameImg.removeAttribute('src');
    if (view === 'gallery') stopImageWatch();
    view = 'toc';
    panel.dataset.view = 'toc';
    panel.classList.remove('wae-image-mode');
    stage.classList.remove('wae-visible');
    if (!hasToc) {
      window.setTimeout(() => {
        if (!panel.classList.contains('wae-image-mode')) panel.hidden = true;
      }, 340);
    }
  };

  /* -------- 分享图 -------- */
  async function generate(force = false): Promise<boolean> {
    const contentRoot = document.querySelector<HTMLElement>(SEL.content) ?? options.contentRoot;
    const { text } = textForPrompt(contentRoot);
    if (!text.trim()) {
      showError('E_NO_CONTENT');
      return false;
    }
    const response = await sendToBackground<SummaryResult>({
      type: MSG.GENERATE_SUMMARY,
      url: options.url,
      text,
      title: options.title,
      force,
    });
    if (!response.ok) {
      summary = null;
      resetPoster();
      showError(response.error.code, response.error.message);
      return false;
    }
    summary = response.data;
    resetPoster();
    return true;
  }

  async function ensurePoster(): Promise<{ blob: Blob; stillUrl: string; animatedUrl: string }> {
    if (poster) return poster;
    const input = {
      title: options.title,
      summary: summary?.summary ?? '',
      author: options.author,
      url: options.url,
    };
    const { canvas } = await withRenderTimeout(() => rasterizePoster(input), RENDER_TIMEOUT_MS);
    const blob = await canvasToBlob(canvas);
    const { svg } = animatedPosterSvg(input);
    poster = {
      blob,
      stillUrl: URL.createObjectURL(blob),
      animatedUrl: URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })),
    };
    return poster;
  }

  async function runShare(trigger: HTMLButtonElement): Promise<void> {
    if (busy) return;
    busy = true;
    setBusy(true, trigger);
    hideError();
    try {
      if (!summary) {
        const ok = await generate();
        if (!ok) return;
      }
      await ensurePoster();
      openView('share');
      if (poster) frameImg.src = document.hidden ? poster.stillUrl : poster.animatedUrl;
    } catch (error) {
      const timeout = error instanceof Error && error.message === 'render-timeout';
      showError('E_RENDER', timeout ? '分享图渲染超时，请重试。' : '分享图渲染失败，请重试。', () =>
        void runShare(trigger),
      );
    } finally {
      busy = false;
      setBusy(false, trigger);
    }
  }

  /* -------- 文章图集 -------- */
  /** 建一个图集格子；点击时才用最新 gallery 计算索引，避免增量后索引错位。 */
  function createGalleryItem(image: ArticleImage, index: number, isNew: boolean): HTMLElement {
    const item = el('button', 'wae-gallery-item');
    item.type = 'button';
    item.dataset.src = image.src;
    item.setAttribute('aria-label', image.alt || `第 ${index + 1} 张图`);

    const img = el('img');
    img.loading = 'lazy';
    img.decoding = 'async';
    img.alt = image.alt;
    img.dataset.src = image.src;
    // 加载完成后淡入，避免「先白框再跳图」的观感。
    img.addEventListener('load', () => img.classList.add('wae-loaded'), { once: true });
    if (!galleryObserver) img.src = image.src;

    item.append(img);
    item.addEventListener('click', () => {
      const current = gallery ?? [];
      const index = current.findIndex((candidate) => candidate.src === image.src);
      openZoom(current, index < 0 ? 0 : index, item);
    });

    if (isNew && !img.getAttribute('src')) galleryObserver?.observe(item);
    return item;
  }

  /**
   * 增量更新网格：已存在的格子（按 data-src 识别）原地保留，只插入新增、移除消失。
   * 全量重建会让所有 <img> 重新解码，视觉上就是「整片闪一下」。
   */
  function updateGallery(images: ArticleImage[]): void {
    if (!galleryObserver && typeof IntersectionObserver !== 'undefined') {
      galleryObserver = new IntersectionObserver(
        (records) => {
          for (const record of records) {
            if (!record.isIntersecting) continue;
            const img = record.target.querySelector('img');
            const deferred = img?.dataset.src;
            if (img && deferred && !img.getAttribute('src')) img.src = deferred;
            galleryObserver?.unobserve(record.target);
          }
        },
        // 严格按可视区触发，避免把整篇文章的图一次性拉下来。
        { root: galleryGrid, rootMargin: '0px' },
      );
    }

    const existing = new Map<string, HTMLElement>();
    for (const item of Array.from(galleryGrid.children)) {
      const src = (item as HTMLElement).dataset.src;
      if (src) existing.set(src, item as HTMLElement);
    }
    const wanted = new Set(images.map((image) => image.src));

    for (const [src, item] of existing) {
      if (wanted.has(src)) continue;
      // 先解除观察再移除，避免复用 observer 的观察集合无限累积。
      galleryObserver?.unobserve(item);
      item.remove();
      existing.delete(src);
    }

    let cursor: ChildNode | null = galleryGrid.firstChild;
    images.forEach((image, index) => {
      const known = existing.get(image.src);
      const item = known ?? createGalleryItem(image, index, true);
      if (known) {
        // 增量后位置会变，无 alt 的序号兜底文案要跟着刷新，否则读屏会播报旧序号。
        if (!image.alt) known.setAttribute('aria-label', `第 ${index + 1} 张图`);
        // 位置正确就完全不碰它（不移动、不重建、不重设 src）。
        if (item === cursor) {
          cursor = cursor?.nextSibling ?? null;
        } else {
          galleryGrid.insertBefore(item, cursor);
        }
        return;
      }
      galleryGrid.insertBefore(item, cursor);
    });
  }

  function runGallery(trigger?: HTMLButtonElement): void {
    hideError();
    const contentRoot = document.querySelector<HTMLElement>(SEL.content) ?? options.contentRoot;
    // 每次打开都重新提取：懒加载图片可能在此前之后才出现。
    gallery = extractArticleImages(contentRoot);
    if (gallery.length === 0) {
      if (view !== 'toc') closeView();
      showError('E_NO_IMAGE', undefined, () => runGallery(trigger));
      return;
    }
    updateGallery(gallery);
    openView('gallery');
    // 图集打开期间才跟随页面懒加载补充。
    startImageWatch();
  }

  /* -------- 跟随页面懒加载补充图集 -------- */
  const syncGallery = () => {
    const contentRoot = document.querySelector<HTMLElement>(SEL.content) ?? options.contentRoot;
    const next = extractArticleImages(contentRoot);
    if (next.length === 0) return;
    const previous = gallery;
    const unchanged =
      previous !== null &&
      previous.length === next.length &&
      previous.every((image, index) => image.src === next[index]?.src);
    if (unchanged) return;

    gallery = next;
    if (view === 'gallery') {
      updateGallery(next);
      galleryCount.textContent = `${next.length} 张`;
    }
  };

  let syncTimer = 0;
  const scheduleSync = () => {
    clearTimeout(syncTimer);
    // 页面懒加载会成批插入/改写 img，防抖后统一提取一次。
    syncTimer = window.setTimeout(syncGallery, 400);
  };
  let imageObserver: MutationObserver | null = null;

  /** 只在图集打开期间观察页面：从不看图集的用户不该为它付出扫描成本。 */
  const startImageWatch = () => {
    if (imageObserver) return;
    imageObserver = new MutationObserver(scheduleSync);
    // 观察整个文档：微信可能在稍后整体替换 #js_content，只盯旧引用会漏。
    imageObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-src', 'src', 'data-type'],
    });
  };

  const stopImageWatch = () => {
    imageObserver?.disconnect();
    imageObserver = null;
    clearTimeout(syncTimer);
  };

  /* -------- 下载整组插图 -------- */
  const guessExt = (mime: string, url: string): string => {
    if (mime.includes('png') || /wx_fmt=png/i.test(url)) return 'png';
    if (mime.includes('webp') || /wx_fmt=webp/i.test(url)) return 'webp';
    if (mime.includes('gif') || /wx_fmt=gif/i.test(url)) return 'gif';
    return 'jpg';
  };

  async function runDownloadAll(): Promise<void> {
    if (!gallery || gallery.length === 0) return;
    const total = gallery.length;
    const picker = (
      window as unknown as {
        showDirectoryPicker?: (options?: { mode?: string }) => Promise<FileSystemDirectoryHandleLike>;
      }
    ).showDirectoryPicker;

    downloadAllBtn.disabled = true;
    labelOf(downloadAllBtn).textContent = '下载中';
    hideError();

    try {
      let dir: FileSystemDirectoryHandleLike | null = null;
      if (picker) {
        try {
          dir = await picker.call(window, { mode: 'readwrite' });
        } catch {
          // 用户取消选择目录：直接中止，不要退回逐张弹下载。
          labelOf(downloadAllBtn).textContent = '下载';
          return;
        }
      }

      let saved = 0;
      for (let index = 0; index < total; index += 1) {
        const image = gallery[index];
        try {
          const response = await fetch(image.src);
          if (!response.ok) continue;
          const blob = await response.blob();
          const name = `${String(index + 1).padStart(2, '0')}.${guessExt(blob.type, image.src)}`;
          if (dir) {
            const handle = await dir.getFileHandle(name, { create: true });
            const writable = await handle.createWritable();
            await writable.write(blob);
            await writable.close();
          } else {
            downloadBlob(blob, `公众号图集-${name}`);
          }
          saved += 1;
        } catch {
          // 单张失败不影响其它
        }
      }

      flash(downloadAllBtn, saved > 0 ? `已存${saved}` : '失败', '下载');
      if (saved === 0) showError('E_DOWNLOAD');
    } finally {
      downloadAllBtn.disabled = false;
    }
  }

  downloadAllBtn.addEventListener('click', () => void runDownloadAll());

  /* -------- 放大查看（支持多图切换） -------- */
  const updateZoomChrome = () => {
    if (!zoom) return;
    const total = zoom.images.length;
    zoom.counter.textContent = `${zoom.index + 1} / ${total}`;
    zoom.prev.style.display = total > 1 ? 'flex' : 'none';
    zoom.next.style.display = total > 1 ? 'flex' : 'none';
    zoom.counter.style.display = total > 1 ? 'block' : 'none';
  };

  function stepZoom(delta: number): void {
    if (!zoom || zoom.images.length <= 1) return;
    const total = zoom.images.length;
    zoom.index = (zoom.index + delta + total) % total;
    const current = zoom.images[zoom.index];
    zoom.img.src = current.src;
    zoom.img.alt = current.alt || `第 ${zoom.index + 1} 张图`;
    updateZoomChrome();
  }

  function openZoom(images: ArticleImage[], index: number, from: HTMLElement): void {
    if (zoom) closeZoom();
    const rect = from.getBoundingClientRect();
    const margin = 32;
    const scale = Math.min(
      (window.innerWidth - margin * 2) / SHARE_WIDTH,
      (window.innerHeight - margin * 2) / SHARE_HEIGHT,
    );
    const targetWidth = Math.max(120, SHARE_WIDTH * scale);
    const targetHeight = Math.max(160, SHARE_HEIGHT * scale);

    const overlay = el('div', 'wae-zoom');
    const img = el('img', 'wae-zoom-img');
    img.alt = images[index]?.alt || '图片放大';
    img.src = images[index]?.src ?? '';
    Object.assign(img.style, {
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });

    const prev = el('button', 'wae-zoom-nav wae-zoom-prev');
    prev.type = 'button';
    prev.append(icon(SVG.prev));
    prev.addEventListener('click', (event) => {
      event.stopPropagation();
      stepZoom(-1);
    });

    const next = el('button', 'wae-zoom-nav wae-zoom-next');
    next.type = 'button';
    next.append(icon(SVG.next));
    next.addEventListener('click', (event) => {
      event.stopPropagation();
      stepZoom(1);
    });

    const counter = el('div', 'wae-zoom-counter');

    overlay.append(img, prev, next, counter);
    overlay.addEventListener('click', () => closeZoom());
    img.addEventListener('click', (event) => event.stopPropagation());
    shadow.appendChild(overlay);

    zoom = { images, index, overlay, img, prev, next, counter };
    updateZoomChrome();

    requestAnimationFrame(() => {
      overlay.classList.add('wae-visible');
      img.style.left = `${(window.innerWidth - targetWidth) / 2}px`;
      img.style.top = `${(window.innerHeight - targetHeight) / 2}px`;
      img.style.width = `${targetWidth}px`;
      img.style.height = `${targetHeight}px`;
    });
  }

  function closeZoom(): void {
    if (!zoom) return;
    const current = zoom;
    const items = Array.from(galleryGrid.querySelectorAll<HTMLElement>('.wae-gallery-item'));
    const origin =
      view === 'share' ? frame : (items[current.index] ?? items[0] ?? frame);
    const to = origin.getBoundingClientRect();
    current.img.style.left = `${to.left}px`;
    current.img.style.top = `${to.top}px`;
    current.img.style.width = `${to.width}px`;
    current.img.style.height = `${to.height}px`;
    current.overlay.classList.remove('wae-visible');

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      current.overlay.remove();
      if (zoom === current) zoom = null;
    };
    current.img.addEventListener('transitionend', finish, { once: true });
    window.setTimeout(finish, 420);
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (!zoom) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeZoom();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      stepZoom(-1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      stepZoom(1);
    }
  };
  document.addEventListener('keydown', onKeyDown);

  // 页面切到后台时换成静态图，避免不可见状态下的动画开销。
  const onVisibilityChange = () => {
    if (!poster || view !== 'share') return;
    frameImg.src = document.hidden ? poster.stillUrl : poster.animatedUrl;
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  /* -------- 事件 -------- */
  copyBtn.addEventListener('click', () => {
    void (async () => {
      if (!poster) return;
      const copied = await copyPngToClipboard(poster.blob);
      flash(copyBtn, copied ? '已复制' : '复制失败', '复制');
    })();
  });

  downloadBtn.addEventListener('click', () => {
    if (!poster) return;
    downloadBlob(poster.blob, safeFilename(options.title || '公众号文章', Date.now()));
    flash(downloadBtn, '已下载', '下载');
  });

  frame.addEventListener('click', () => {
    if (!poster) return;
    openZoom([{ src: poster.stillUrl, alt: '分享图' }], 0, frame);
  });

  const runRegenerate = () => {
    void (async () => {
      if (busy) return;
      busy = true;
      regenerateBtn.disabled = true;
      regenerateBtn.classList.add('wae-busy');
      labelOf(regenerateBtn).textContent = '生成中';
      hideError();
      try {
        const ok = await generate(true);
        if (!ok) return;
        await ensurePoster();
        // 换一张新海报：旧 objectURL 已随 resetPoster 释放。
        if (poster) frameImg.src = document.hidden ? poster.stillUrl : poster.animatedUrl;
      } catch (error) {
        const timeout = error instanceof Error && error.message === 'render-timeout';
        showError('E_RENDER', timeout ? '分享图渲染超时，请重试。' : '分享图渲染失败，请重试。', runRegenerate);
      } finally {
        busy = false;
        regenerateBtn.disabled = false;
        regenerateBtn.classList.remove('wae-busy');
        labelOf(regenerateBtn).textContent = '重写';
      }
    })();
  };

  regenerateBtn.addEventListener('click', runRegenerate);

  shareBtn.addEventListener('click', () => void runShare(shareBtn));
  dockShare?.addEventListener('click', () => void runShare(dockShare));
  galleryBtn.addEventListener('click', () => runGallery(galleryBtn));
  dockGallery?.addEventListener('click', () => runGallery(dockGallery));
  backBtn.addEventListener('click', () => closeView());
  toggle?.addEventListener('click', () => applyCollapsed(!collapsed));

  applyCollapsed(initialCollapsed);

  if (toc && hasToc) {
    spy = createScrollSpy(entries, (index) => {
      const links = Array.from(toc?.querySelectorAll<HTMLElement>('.wae-toc-item') ?? []);
      links.forEach((link, i) => link.classList.toggle('wae-active', i === index));
    });
    spy.start();
  }

  return {
    destroy() {
      spy?.stop();
      spy = null;
      clearTimeout(flashTimer);
      closeZoom();
      galleryObserver?.disconnect();
      galleryObserver = null;
      stopImageWatch();
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      resetPoster();
      wrap.remove();
      options.host.remove();
    },
    setCollapsed: applyCollapsed,
    isCollapsed: () => collapsed,
    hasToc: () => hasToc,
  };
}