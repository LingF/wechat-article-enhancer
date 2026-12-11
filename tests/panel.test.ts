import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { extractArticleImages } from '@/content/extract-images';
import type { ArticleImage } from '@/content/extract-images';
import { createPanel, type PanelHandle } from '@/content/sidebar/Panel';
import type { TocEntry } from '@/content/toc';
import { copyPngToClipboard } from '@/share/clipboard';
import { downloadBlob } from '@/share/download';
import { animatedPosterSvg, rasterizePoster } from '@/share/render-image';
import { MSG } from '@/shared/messages';

// Vitest 默认不处理 CSS 导入（?inline 会得到空串），直接读源码样式，才能在 jsdom 里断言 display。
const panelCss = readFileSync(resolve(process.cwd(), 'src/content/sidebar/styles.css'), 'utf8');

// 光栅化在 jsdom 里没有真实 canvas/SVG 解码，这里只验证「拿结果 → 挂载」的契约。
// 静态 PNG（rasterizePoster）与动效 SVG（animatedPosterSvg）都来自同一份输入。
vi.mock('@/share/render-image', () => ({
  rasterizePoster: vi.fn(async () => ({
    canvas: document.createElement('canvas'),
    layout: {} as never,
    svg: '',
  })),
  animatedPosterSvg: vi.fn(() => ({
    svg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
    layout: {} as never,
  })),
  withRenderTimeout: vi.fn(async (task: () => unknown) => task()),
}));

vi.mock('@/share/download', () => ({
  canvasToBlob: vi.fn(async () => new Blob(['x'], { type: 'image/png' })),
  downloadBlob: vi.fn(),
  safeFilename: vi.fn((title: string) => `${title}.png`),
}));

// 图集提取依赖真实文章 DOM；面板测试只关心「拿到图片后怎么渲染」，逐条替换返回值。
vi.mock('@/content/extract-images', () => ({
  extractArticleImages: vi.fn(() => []),
}));

// 剪贴板与下载在 jsdom 里不可用，只断言面板调用了它们并给出反馈。
vi.mock('@/share/clipboard', () => ({
  copyPngToClipboard: vi.fn(async () => true),
}));

const galleryImages: ArticleImage[] = [
  { src: 'https://mmbiz.qpic.cn/gallery-1.png', alt: '图一' },
  { src: 'https://mmbiz.qpic.cn/gallery-2.png', alt: '图二' },
  { src: 'https://mmbiz.qpic.cn/gallery-3.png', alt: '' },
  { src: 'https://mmbiz.qpic.cn/gallery-4.png', alt: '图四' },
];

/** jsdom 没有 IntersectionObserver：用可控替身验证「进入视口才加载」的懒加载分支。 */
class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];

  readonly observed: Element[] = [];
  private readonly callback: IntersectionObserverCallback;

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    FakeIntersectionObserver.instances.push(this);
  }

  observe(target: Element): void {
    this.observed.push(target);
  }

  unobserve(target: Element): void {
    const index = this.observed.indexOf(target);
    if (index >= 0) this.observed.splice(index, 1);
  }

  disconnect(): void {
    this.observed.length = 0;
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  trigger(targets: Element[], isIntersecting = true): void {
    this.callback(
      targets.map((target) => ({ target, isIntersecting }) as IntersectionObserverEntry),
      this as unknown as IntersectionObserver,
    );
  }
}

const successResponse = {
  ok: true as const,
  data: {
    summary: '核心观点内容',
    cached: false,
    model: 'model-x',
    at: 1,
    truncated: false,
  },
};

const sendMessage = vi.fn();
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

beforeEach(() => {
  vi.clearAllMocks();
  sendMessage.mockReset();
  sendMessage.mockResolvedValue(successResponse);
  vi.mocked(extractArticleImages).mockReturnValue([]);
  FakeIntersectionObserver.instances.length = 0;
  vi.stubGlobal('chrome', {
    runtime: { id: 'test-extension-id', sendMessage },
  });
  // jsdom 没有 rAF 时 Panel 的「先渲染一帧再切类」会抛错，这里同步执行回调。
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  // jsdom 未实现 createObjectURL；image view 需要它拿到 <img src>。
  // 静态 PNG 与动效 SVG 拿到不同 URL，才能断言「可见挂动效、页面隐藏换静态」。
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn((blob: Blob) => (blob.type.includes('svg') ? 'blob:mock-svg' : 'blob:mock')),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: originalCreateObjectURL,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: originalRevokeObjectURL,
  });
});

interface PanelFixture {
  host: HTMLDivElement;
  shadow: ShadowRoot;
  handle: PanelHandle;
  panel: HTMLElement;
}

/**
 * 挂载与生产一致的 shadow host（含真实样式），这样 display 断言才反映可见性。
 * 标题固定为自带的「第N章」编号：shouldAutoIndex 判定为 false，目录项退回纯文本，
 * 因此下面的 textContent 断言不会被自动序号干扰（自动编号见本文件末尾的专用用例）。
 */
function mountPanel(entryCount: number, settings: unknown = null): PanelFixture {
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = panelCss;
  shadow.appendChild(style);
  document.body.append(host);

  const contentRoot = document.createElement('div');
  contentRoot.id = 'js_content';
  document.body.append(contentRoot);

  const entries: TocEntry[] = [];
  for (let index = 0; index < entryCount; index += 1) {
    const element = document.createElement('h2');
    element.textContent = `第${index + 1}章`;
    contentRoot.append(element);
    entries.push({ level: 2, text: `第${index + 1}章`, element });
  }
  contentRoot.append(document.createTextNode('正文内容'));

  const handle = createPanel(
    {
      host,
      shadow,
      contentRoot,
      title: '测试文章',
      author: '增长实验室',
      url: 'https://mp.weixin.qq.com/s/test',
      entries,
      settings,
    },
    false,
  );

  const panel = shadow.querySelector<HTMLElement>('.wae-panel');
  if (!panel) throw new Error('.wae-panel 未渲染');
  return { host, shadow, handle, panel };
}

interface EntrySpec {
  level: number;
  text: string;
}

interface EntriesFixture extends PanelFixture {
  entries: TocEntry[];
}

/** 按给定的 level/text 挂载面板：文本可自带编号，用来验证自动编号的开关。 */
function mountEntries(specs: EntrySpec[]): EntriesFixture {
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = panelCss;
  shadow.appendChild(style);
  document.body.append(host);

  const contentRoot = document.createElement('div');
  contentRoot.id = 'js_content';
  document.body.append(contentRoot);

  const entries: TocEntry[] = specs.map((spec) => {
    const element = document.createElement(spec.level <= 2 ? 'h2' : 'h3');
    element.textContent = spec.text;
    contentRoot.append(element);
    return { level: spec.level, text: spec.text, element };
  });

  const handle = createPanel(
    {
      host,
      shadow,
      contentRoot,
      title: '测试文章',
      author: '增长实验室',
      url: 'https://mp.weixin.qq.com/s/test',
      entries,
      settings: null,
    },
    false,
  );

  const panel = shadow.querySelector<HTMLElement>('.wae-panel');
  if (!panel) throw new Error('.wae-panel 未渲染');
  return { host, shadow, handle, panel, entries };
}

function q<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const node = root.querySelector<T>(selector);
  if (!node) throw new Error(`缺少元素：${selector}`);
  return node;
}

function display(element: Element): string {
  return getComputedStyle(element).display;
}

describe('createPanel：有章节（entries ≥ 3）', () => {
  it('渲染目录，头部固定五段：标题 / 返回 / 目录操作区 / 图集操作区 / 分享操作区', () => {
    const { shadow, handle, panel } = mountPanel(3);
    try {
      expect(handle.hasToc()).toBe(true);
      expect(handle.isCollapsed()).toBe(false);
      expect(panel.hidden).toBe(false);
      expect(q(shadow, '.wae-wrap').classList.contains('wae-dock-mode')).toBe(false);

      const items = Array.from(shadow.querySelectorAll<HTMLElement>('.wae-toc-item'));
      expect(items.map((item) => item.textContent)).toEqual(['第1章', '第2章', '第3章']);

      const head = q(shadow, '.wae-head');
      const title = q(head, '.wae-head-title');
      const back = q(head, '.wae-back');
      const actions = q(head, '.wae-browse-actions');
      const galleryActions = q(head, '.wae-gallery-actions');
      const shareActions = q(head, '.wae-share-actions');
      // 头部固定五段，顺序与源码 head.append 一致：标题 / 返回 / 目录 / 图集 / 分享操作区。
      expect(head.children).toHaveLength(5);
      expect(Array.from(head.children)).toEqual([
        title,
        back,
        actions,
        galleryActions,
        shareActions,
      ]);
      expect(title.textContent).toBe('目录');

      const galleryBtn = q<HTMLButtonElement>(actions, '.wae-gallery-btn');
      const shareBtn = q<HTMLButtonElement>(actions, '.wae-share-btn');
      const toggle = q<HTMLButtonElement>(actions, '.wae-toggle');
      // 目录操作区顺序固定：图集 → 分享 → 收起。
      expect(Array.from(actions.children)).toEqual([galleryBtn, shareBtn, toggle]);
      expect(galleryBtn.querySelector('svg')).not.toBeNull();
      expect(galleryBtn.querySelector('span')?.textContent).toBe('图集');
      expect(shareBtn.querySelector('svg')).not.toBeNull();
      expect(shareBtn.querySelector('span')?.textContent).toBe('分享');
      expect(toggle.previousElementSibling).toBe(shareBtn);

      // 图集操作区：张数在左、下载在右；分享操作区只有「重写」。
      const galleryCount = q<HTMLElement>(galleryActions, '.wae-gallery-count');
      const downloadAll = q<HTMLButtonElement>(galleryActions, '.wae-download-all');
      expect(Array.from(galleryActions.children)).toEqual([galleryCount, downloadAll]);
      expect(galleryCount.textContent).toBe('');
      expect(downloadAll.querySelector('svg')).not.toBeNull();
      expect(downloadAll.querySelector('span')?.textContent).toBe('下载');

      const regenerate = q<HTMLButtonElement>(shareActions, '.wae-regenerate');
      expect(Array.from(shareActions.children)).toEqual([regenerate]);
      expect(regenerate.querySelector('svg')).not.toBeNull();
      expect(regenerate.querySelector('span')?.textContent).toBe('重写');

      expect(panel.dataset.view).toBe('toc');
      expect(display(back)).toBe('none');
      expect(display(title)).not.toBe('none');
      expect(display(actions)).toBe('flex');
      // 目录态只显示目录操作区；两个图片态的按钮仍在 DOM 里，但不可见。
      expect(display(galleryActions)).toBe('none');
      expect(display(shareActions)).toBe('none');
      expect(display(shareBtn)).not.toBe('none');
      expect(display(galleryBtn)).not.toBe('none');
      // 无章节模式专用的 dock 容器在有章节时隐藏，避免出现第二个可交互入口。
      expect(display(q(shadow, '.wae-dock'))).toBe('none');
      expect(sendMessage).not.toHaveBeenCalled();
    } finally {
      handle.destroy();
    }
  });

  it('舞台包含分享图框（复制 / 下载）与空图集面板，目录视图下两者都不显示', () => {
    const { shadow, handle, panel } = mountPanel(3);
    try {
      const stage = q(shadow, '.wae-stage');
      expect(stage.classList.contains('wae-visible')).toBe(false);
      expect(panel.dataset.view).toBe('toc');
      // 旧的 .wae-image-view 已改名为 .wae-stage，不应再出现。
      expect(shadow.querySelector('.wae-image-view')).toBeNull();

      // 两个 pane 的可见性由 panel[data-view] 决定，目录态下都不参与布局。
      const sharePane = q(stage, '.wae-share-pane');
      const galleryPane = q(stage, '.wae-gallery-pane');
      expect(display(sharePane)).toBe('none');
      expect(display(galleryPane)).toBe('none');

      const frame = q<HTMLButtonElement>(sharePane, '.wae-frame');
      expect(frame.tagName).toBe('BUTTON');
      expect(frame.querySelector('img')).not.toBeNull();

      const actions = Array.from(
        sharePane.querySelectorAll<HTMLButtonElement>('.wae-image-actions .wae-icon-btn'),
      );
      expect(actions.map((button) => button.querySelector('span')?.textContent)).toEqual([
        '复制',
        '下载',
      ]);
      expect(actions.every((button) => button.querySelector('svg'))).toBe(true);
      // DOM 契约里的类名：.wae-copy / .wae-download。
      expect(q(sharePane, '.wae-image-actions .wae-copy')).toBe(actions[0]);
      expect(q(sharePane, '.wae-image-actions .wae-download')).toBe(actions[1]);

      // 图集是懒加载：没点按钮前网格为空。
      expect(q(galleryPane, '.wae-gallery').children).toHaveLength(0);
    } finally {
      handle.destroy();
    }
  });

  it('点分享生成摘要后滑入分享 pane，点返回回到目录', async () => {
    const { shadow, handle, panel } = mountPanel(3);
    try {
      const shareBtn = q<HTMLButtonElement>(shadow, '.wae-share-btn');
      const stage = q(shadow, '.wae-stage');
      shareBtn.click();

      await vi.waitFor(() => expect(panel.dataset.view).toBe('share'));

      expect(panel.classList.contains('wae-image-mode')).toBe(true);
      expect(stage.classList.contains('wae-visible')).toBe(true);
      expect(display(stage)).toBe('flex');
      expect(display(q(shadow, '.wae-share-pane'))).toBe('flex');
      expect(display(q(shadow, '.wae-gallery-pane'))).toBe('none');
      // 页面可见时挂的是动效 SVG（同一份布局的动画版），不是静态 PNG。
      expect(q<HTMLImageElement>(stage, '.wae-frame img').getAttribute('src')).toBe(
        'blob:mock-svg',
      );
      expect(display(q(shadow, '.wae-back'))).not.toBe('none');
      // 图片态：目录标题与目录操作区让位给「返回 + 分享操作区」，图集操作区不参与。
      expect(panel.classList.contains('wae-image-mode')).toBe(true);
      expect(display(q(shadow, '.wae-head-title'))).toBe('none');
      expect(display(q(shadow, '.wae-browse-actions'))).toBe('none');
      expect(display(q(shadow, '.wae-share-actions'))).toBe('flex');
      expect(display(q(shadow, '.wae-gallery-actions'))).toBe('none');
      expect(display(q(shadow, '.wae-regenerate'))).not.toBe('none');
      expect(panel.contains(shareBtn)).toBe(true);
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: MSG.GENERATE_SUMMARY,
          url: 'https://mp.weixin.qq.com/s/test',
          title: '测试文章',
          text: expect.stringContaining('正文内容'),
        }),
      );

      q<HTMLButtonElement>(shadow, '.wae-back').click();
      expect(panel.dataset.view).toBe('toc');
      expect(panel.classList.contains('wae-image-mode')).toBe(false);
      expect(stage.classList.contains('wae-visible')).toBe(false);
      expect(display(q(shadow, '.wae-back'))).toBe('none');
      expect(display(q(shadow, '.wae-head-title'))).not.toBe('none');
      expect(display(q(shadow, '.wae-browse-actions'))).toBe('flex');
      expect(display(q(shadow, '.wae-share-actions'))).toBe('none');
      expect(display(q(shadow, '.wae-gallery-actions'))).toBe('none');
      expect(display(shareBtn)).not.toBe('none');
      expect(panel.hidden).toBe(false);
    } finally {
      handle.destroy();
    }
  });

  it('静态 PNG 与动效 SVG 同源生成，返回时移除 src 停止动画', async () => {
    const { shadow, handle, panel } = mountPanel(3);
    try {
      q<HTMLButtonElement>(shadow, '.wae-share-btn').click();
      await vi.waitFor(() => expect(panel.classList.contains('wae-image-mode')).toBe(true));

      const img = q<HTMLImageElement>(shadow, '.wae-frame img');
      expect(img.hasAttribute('src')).toBe(true);
      expect(img.getAttribute('src')).toBe('blob:mock-svg');

      // 两个来源必须是同一份输入，否则 PNG 与动效会视觉不一致。
      expect(vi.mocked(rasterizePoster)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(animatedPosterSvg)).toHaveBeenCalledTimes(1);
      const stillInput = vi.mocked(rasterizePoster).mock.calls[0][0];
      const animatedInput = vi.mocked(animatedPosterSvg).mock.calls[0][0];
      expect(animatedInput).toEqual(stillInput);
      expect(stillInput).toMatchObject({
        title: '测试文章',
        author: '增长实验室',
        summary: '核心观点内容',
        url: 'https://mp.weixin.qq.com/s/test',
      });

      // 一份 PNG blob + 一份 SVG blob，各自一个 object URL，返回/销毁时都要回收。
      const createUrl = vi.mocked(URL.createObjectURL);
      expect(createUrl).toHaveBeenCalledTimes(2);
      expect((createUrl.mock.calls[0][0] as Blob).type).toBe('image/png');
      expect((createUrl.mock.calls[1][0] as Blob).type).toContain('image/svg+xml');

      q<HTMLButtonElement>(shadow, '.wae-back').click();
      expect(img.hasAttribute('src')).toBe(false);

      // 返回只是停止动画，海报仍缓存；destroy 才回收两个 object URL。
      handle.destroy();
      expect(vi.mocked(URL.revokeObjectURL)).toHaveBeenCalledTimes(2);
      expect(vi.mocked(URL.revokeObjectURL)).toHaveBeenCalledWith('blob:mock');
      expect(vi.mocked(URL.revokeObjectURL)).toHaveBeenCalledWith('blob:mock-svg');
    } finally {
      handle.destroy();
    }
  });

  it('页面隐藏时切到静态 PNG，恢复可见再切回动效 SVG', async () => {
    const { shadow, handle, panel } = mountPanel(3);
    const doc = document as unknown as Record<string, unknown>;
    try {
      q<HTMLButtonElement>(shadow, '.wae-share-btn').click();
      await vi.waitFor(() => expect(panel.classList.contains('wae-image-mode')).toBe(true));

      const img = q<HTMLImageElement>(shadow, '.wae-frame img');
      expect(img.getAttribute('src')).toBe('blob:mock-svg');

      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(img.getAttribute('src')).toBe('blob:mock');

      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(img.getAttribute('src')).toBe('blob:mock-svg');

      // 已退出图片态：切后台不应把图凭空挂回来。
      q<HTMLButtonElement>(shadow, '.wae-back').click();
      expect(img.hasAttribute('src')).toBe(false);
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(img.hasAttribute('src')).toBe(false);
    } finally {
      delete doc.hidden;
      handle.destroy();
    }
  });

  it('注册 visibilitychange 监听，destroy 时解除', () => {
    const addSpy = vi.spyOn(document, 'addEventListener');
    const removeSpy = vi.spyOn(document, 'removeEventListener');
    const { handle } = mountPanel(3);

    const registered = addSpy.mock.calls.find(([type]) => type === 'visibilitychange');
    expect(registered).toBeDefined();
    const listener = registered?.[1];
    expect(typeof listener).toBe('function');

    handle.destroy();
    expect(removeSpy).toHaveBeenCalledWith('visibilitychange', listener);
  });

  it('生成中禁用分享按钮并显示「生成中」，完成后恢复', async () => {
    const { shadow, handle, panel } = mountPanel(3);
    let resolveSend: ((value: unknown) => void) | undefined;
    sendMessage.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSend = resolve;
        }),
    );
    try {
      const shareBtn = q<HTMLButtonElement>(shadow, '.wae-share-btn');
      shareBtn.click();

      await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
      expect(shareBtn.disabled).toBe(true);
      expect(shareBtn.querySelector('span')?.textContent).toBe('生成中');

      resolveSend?.(successResponse);
      await vi.waitFor(() => expect(panel.classList.contains('wae-image-mode')).toBe(true));
      expect(shareBtn.disabled).toBe(false);
      // 忙碌结束必须回到入口文案「分享」——与初始渲染一致，不能变回旧的「分享图」。
      expect(shareBtn.querySelector('span')?.textContent).toBe('分享');
    } finally {
      handle.destroy();
    }
  });

  it('返回后再次分享复用已有摘要与图片，不重复请求背景页', async () => {
    const { shadow, handle, panel } = mountPanel(3);
    try {
      const shareBtn = q<HTMLButtonElement>(shadow, '.wae-share-btn');
      shareBtn.click();
      await vi.waitFor(() => expect(panel.classList.contains('wae-image-mode')).toBe(true));

      q<HTMLButtonElement>(shadow, '.wae-back').click();
      await vi.waitFor(() => expect(panel.classList.contains('wae-image-mode')).toBe(false));

      shareBtn.click();
      await vi.waitFor(() => expect(panel.classList.contains('wae-image-mode')).toBe(true));
      expect(sendMessage).toHaveBeenCalledTimes(1);
    } finally {
      handle.destroy();
    }
  });

  it('点重写强制重新生成：payload 带 force: true，忙碌期间「生成中」，完成后换新海报', async () => {
    const { shadow, handle, panel } = mountPanel(3);
    let releaseSecond: ((value: unknown) => void) | undefined;
    try {
      q<HTMLButtonElement>(shadow, '.wae-share-btn').click();
      await vi.waitFor(() => expect(panel.dataset.view).toBe('share'));

      // 首次生成不是重写：不能带 force，否则每次分享都绕过缓存。
      const firstPayload = sendMessage.mock.calls[0][0] as { type: string; force?: boolean };
      expect(firstPayload.type).toBe(MSG.GENERATE_SUMMARY);
      expect(firstPayload.force ?? false).toBe(false);
      expect(rasterizePoster).toHaveBeenCalledTimes(1);
      expect(vi.mocked(URL.createObjectURL)).toHaveBeenCalledTimes(2);

      // 第二次请求挂起，才能在「生成中」这一刻断言按钮状态。
      sendMessage.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseSecond = resolve;
          }),
      );
      const regenerate = q<HTMLButtonElement>(shadow, '.wae-regenerate');
      regenerate.click();

      await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2));
      expect(regenerate.disabled).toBe(true);
      expect(regenerate.querySelector('span')?.textContent).toBe('生成中');

      const secondPayload = sendMessage.mock.calls[1][0] as { type: string; force?: boolean };
      expect(secondPayload.type).toBe(MSG.GENERATE_SUMMARY);
      // 重写必须绕过缓存，否则拿回来的还是上一版观点。
      expect(secondPayload.force).toBe(true);

      releaseSecond?.(successResponse);
      await vi.waitFor(() => expect(regenerate.disabled).toBe(false));
      expect(regenerate.querySelector('span')?.textContent).toBe('重写');
      // 旧海报随新摘要一起作废：两个 object URL 被回收，再光栅化一张新海报挂回 frame。
      expect(vi.mocked(URL.revokeObjectURL)).toHaveBeenCalledTimes(2);
      expect(rasterizePoster).toHaveBeenCalledTimes(2);
      expect(animatedPosterSvg).toHaveBeenCalledTimes(2);
      expect(vi.mocked(URL.createObjectURL)).toHaveBeenCalledTimes(4);
      expect(panel.dataset.view).toBe('share');
      expect(q<HTMLImageElement>(shadow, '.wae-frame img').getAttribute('src')).toBe(
        'blob:mock-svg',
      );
      expect(q(shadow, '.wae-error').hidden).toBe(true);
    } finally {
      handle.destroy();
    }
  });

  it('复制 / 下载使用当前分享图 blob，并给出「已复制 / 已下载」反馈', async () => {
    const { shadow, handle, panel } = mountPanel(3);
    try {
      q<HTMLButtonElement>(shadow, '.wae-share-btn').click();
      await vi.waitFor(() => expect(panel.dataset.view).toBe('share'));

      q<HTMLButtonElement>(shadow, '.wae-copy').click();
      await vi.waitFor(() => expect(q(shadow, '.wae-copy').textContent).toBe('已复制'));
      expect(copyPngToClipboard).toHaveBeenCalledTimes(1);
      const blob = vi.mocked(copyPngToClipboard).mock.calls[0][0];
      expect(blob.type).toBe('image/png');

      q<HTMLButtonElement>(shadow, '.wae-download').click();
      expect(downloadBlob).toHaveBeenCalledTimes(1);
      // 复制与下载必须是同一份海报 blob，否则两边内容会不一致。
      expect(vi.mocked(downloadBlob).mock.calls[0][0]).toBe(blob);
      expect(vi.mocked(downloadBlob).mock.calls[0][1]).toBe('测试文章.png');
      expect(q(shadow, '.wae-download').textContent).toBe('已下载');
    } finally {
      handle.destroy();
    }
  });

  it('剪贴板不可用时提示「复制失败」，下载仍可用', async () => {
    vi.mocked(copyPngToClipboard).mockResolvedValueOnce(false);
    const { shadow, handle, panel } = mountPanel(3);
    try {
      q<HTMLButtonElement>(shadow, '.wae-share-btn').click();
      await vi.waitFor(() => expect(panel.dataset.view).toBe('share'));

      q<HTMLButtonElement>(shadow, '.wae-copy').click();
      await vi.waitFor(() => expect(q(shadow, '.wae-copy').textContent).toBe('复制失败'));

      q<HTMLButtonElement>(shadow, '.wae-download').click();
      expect(downloadBlob).toHaveBeenCalledTimes(1);
      expect(q(shadow, '.wae-download').textContent).toBe('已下载');
    } finally {
      handle.destroy();
    }
  });

  it('收起后头部仍保留图集与分享按钮，展开可恢复', () => {
    const { shadow, handle, panel } = mountPanel(3);
    try {
      const toggle = q<HTMLButtonElement>(shadow, '.wae-toggle');
      const shareBtn = q<HTMLButtonElement>(shadow, '.wae-share-btn');
      const galleryBtn = q<HTMLButtonElement>(shadow, '.wae-gallery-btn');

      toggle.click();
      expect(panel.classList.contains('wae-collapsed')).toBe(true);
      expect(toggle.textContent).toBe('展开');
      expect(handle.isCollapsed()).toBe(true);
      expect(panel.contains(shareBtn)).toBe(true);
      expect(display(shareBtn)).not.toBe('none');
      expect(panel.contains(galleryBtn)).toBe(true);
      expect(display(galleryBtn)).not.toBe('none');

      toggle.click();
      expect(panel.classList.contains('wae-collapsed')).toBe(false);
      expect(toggle.textContent).toBe('收起');
      expect(handle.isCollapsed()).toBe(false);
    } finally {
      handle.destroy();
    }
  });

  it('生成失败时显示错误与「去设置」，不进入图片态', async () => {
    sendMessage.mockResolvedValue({
      ok: false,
      error: { code: 'E_NO_KEY', message: '还没有配置 API Key，请先在扩展设置里填写。' },
    });
    const { shadow, handle, panel } = mountPanel(3);
    try {
      const shareBtn = q<HTMLButtonElement>(shadow, '.wae-share-btn');
      const errorBox = q(shadow, '.wae-error');
      shareBtn.click();

      await vi.waitFor(() => expect(errorBox.hidden).toBe(false));
      expect(panel.classList.contains('wae-image-mode')).toBe(false);
      expect(errorBox.textContent).toContain('还没有配置 API Key');
      expect(q(errorBox, '.wae-link').textContent).toBe('去设置');
    } finally {
      handle.destroy();
    }
  });

  it('destroy 移除 Shadow DOM 容器与 host', () => {
    const { host, shadow, handle } = mountPanel(3);
    handle.destroy();

    expect(shadow.querySelector('.wae-wrap')).toBeNull();
    expect(host.isConnected).toBe(false);
  });
});

describe('createPanel：无章节（entries < 3）', () => {
  it('dock 模式提供图集 / 分享两个胶囊按钮，面板初始隐藏且舞台不参与布局', () => {
    const { host, shadow, handle, panel } = mountPanel(2);
    try {
      expect(handle.hasToc()).toBe(false);
      expect(q(shadow, '.wae-wrap').classList.contains('wae-dock-mode')).toBe(true);
      expect(shadow.querySelector('.wae-toc')).toBeNull();

      const dock = q(shadow, '.wae-dock');
      expect(display(dock)).toBe('block');
      const dockButtons = Array.from(dock.querySelectorAll<HTMLButtonElement>('button'));
      expect(dockButtons).toHaveLength(2);

      const dockGallery = q<HTMLButtonElement>(dock, '.wae-dock-gallery');
      const dockShare = q<HTMLButtonElement>(dock, '.wae-dock-share');
      expect(dockButtons).toEqual([dockGallery, dockShare]);
      expect(dockGallery.querySelector('svg')).not.toBeNull();
      expect(dockGallery.querySelector('span')?.textContent).toBe('图集');
      expect(dockShare.querySelector('svg')).not.toBeNull();
      expect(dockShare.querySelector('span')?.textContent).toBe('分享');

      expect(panel.hidden).toBe(true);
      expect(panel.dataset.view).toBe('toc');
      // 收起按钮只在有目录时存在；dock 模式没有目录，因此没有 toggle。
      expect(shadow.querySelector('.wae-toggle')).toBeNull();
      expect(display(q(shadow, '.wae-stage'))).toBe('none');
      expect(host.style.top).toBe('auto');
      expect(host.style.bottom).toBe('24px');
      expect(host.style.width).toBe('auto');
      expect(sendMessage).not.toHaveBeenCalled();
    } finally {
      handle.destroy();
    }
  });

  it('点悬浮分享按钮展开卡片，返回后收起', async () => {
    const { shadow, handle, panel } = mountPanel(2);
    try {
      q<HTMLButtonElement>(shadow, '.wae-dock-share').click();
      await vi.waitFor(() => expect(panel.hidden).toBe(false));

      expect(panel.classList.contains('wae-image-mode')).toBe(true);
      expect(panel.dataset.view).toBe('share');
      const stage = q(shadow, '.wae-stage');
      expect(stage.classList.contains('wae-visible')).toBe(true);
      // 只加类名不够：.wae-dock-mode .wae-stage 初始 display:none，必须恢复布局。
      expect(display(stage)).toBe('flex');
      expect(q<HTMLImageElement>(shadow, '.wae-frame img').getAttribute('src')).not.toBeNull();
      expect(display(q(shadow, '.wae-back'))).not.toBe('none');

      q<HTMLButtonElement>(shadow, '.wae-back').click();
      expect(panel.dataset.view).toBe('toc');
      expect(panel.classList.contains('wae-image-mode')).toBe(false);
      expect(stage.classList.contains('wae-visible')).toBe(false);
      await vi.waitFor(() => expect(panel.hidden).toBe(true));
    } finally {
      handle.destroy();
    }
  });

  it('点悬浮图集按钮展开卡片并显示插图网格', () => {
    vi.mocked(extractArticleImages).mockReturnValue(galleryImages);
    const { shadow, handle, panel } = mountPanel(2);
    try {
      q<HTMLButtonElement>(shadow, '.wae-dock-gallery').click();

      expect(panel.hidden).toBe(false);
      expect(panel.dataset.view).toBe('gallery');
      const stage = q(shadow, '.wae-stage');
      expect(stage.classList.contains('wae-visible')).toBe(true);
      expect(display(stage)).toBe('flex');
      expect(shadow.querySelectorAll('.wae-gallery-item')).toHaveLength(galleryImages.length);

      q<HTMLButtonElement>(shadow, '.wae-back').click();
      expect(panel.dataset.view).toBe('toc');
      expect(stage.classList.contains('wae-visible')).toBe(false);
    } finally {
      handle.destroy();
    }
  });

  it('生成失败时面板展开显示错误与「去设置」', async () => {
    sendMessage.mockResolvedValue({
      ok: false,
      error: { code: 'E_NO_KEY', message: '还没有配置 API Key，请先在扩展设置里填写。' },
    });
    const { shadow, handle, panel } = mountPanel(2);
    try {
      const errorBox = q(shadow, '.wae-error');
      q<HTMLButtonElement>(shadow, '.wae-dock-share').click();

      await vi.waitFor(() => expect(errorBox.hidden).toBe(false));
      expect(panel.hidden).toBe(false);
      expect(errorBox.textContent).toContain('还没有配置 API Key');
      expect(q(errorBox, '.wae-link').textContent).toBe('去设置');
    } finally {
      handle.destroy();
    }
  });
});

describe('createPanel：文章图集', () => {
  function contentRoot(): HTMLElement {
    return q<HTMLElement>(document.body, '#js_content');
  }

  it('点图集打开 2 列网格，逐张渲染提取到的插图', () => {
    vi.mocked(extractArticleImages).mockReturnValue(galleryImages);
    const { shadow, handle, panel } = mountPanel(3);
    try {
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();

      // 提取源必须是正文容器，而不是整个 document。
      expect(vi.mocked(extractArticleImages).mock.calls[0]?.[0]).toBe(contentRoot());
      expect(panel.dataset.view).toBe('gallery');
      expect(panel.hidden).toBe(false);
      const stage = q(shadow, '.wae-stage');
      expect(stage.classList.contains('wae-visible')).toBe(true);
      expect(display(q(shadow, '.wae-gallery-pane'))).toBe('flex');
      expect(display(q(shadow, '.wae-share-pane'))).toBe('none');
      expect(display(q(shadow, '.wae-back'))).not.toBe('none');

      const gallery = q(shadow, '.wae-gallery');
      expect(display(gallery)).toBe('grid');
      expect(getComputedStyle(gallery).gridTemplateColumns).toBe('1fr 1fr');

      const items = Array.from(shadow.querySelectorAll<HTMLButtonElement>('.wae-gallery-item'));
      expect(items).toHaveLength(galleryImages.length);
      expect(items.every((item) => item.tagName === 'BUTTON')).toBe(true);
      expect(items.map((item) => q<HTMLImageElement>(item, 'img').getAttribute('src'))).toEqual(
        galleryImages.map((image) => image.src),
      );
      // jsdom 没有 IntersectionObserver，走「立即加载」回退；data-src 必须始终带着真实地址。
      expect(
        items.map((item) => q<HTMLImageElement>(item, 'img').getAttribute('data-src')),
      ).toEqual(galleryImages.map((image) => image.src));
      // 固定高度：旧的 aspect-ratio 在绝对定位舞台里会算成 0，导致卡片叠加。
      expect(items.map((item) => getComputedStyle(item).height)).toEqual(
        galleryImages.map(() => '116px'),
      );
      // jsdom 未实现 loading 的 IDL→属性反射，这里断言 DOM 契约里的属性值。
      expect(items.map((item) => q<HTMLImageElement>(item, 'img').loading)).toEqual(
        galleryImages.map(() => 'lazy'),
      );
      expect(items.map((item) => q<HTMLImageElement>(item, 'img').alt)).toEqual(
        galleryImages.map((image) => image.alt),
      );
      // 没有 alt 的图用序号兜底，保证每个格子有可读名称。
      expect(items[2].getAttribute('aria-label')).toBe('第 3 张图');
      expect(sendMessage).not.toHaveBeenCalled();
    } finally {
      handle.destroy();
    }
  });

  it('进入图集头部显示「N 张」与「下载」，目录操作区隐藏', () => {
    vi.mocked(extractArticleImages).mockReturnValue(galleryImages);
    const { shadow, handle, panel } = mountPanel(3);
    try {
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();

      const galleryActions = q(shadow, '.wae-gallery-actions');
      const count = q(galleryActions, '.wae-gallery-count');
      const downloadAll = q<HTMLButtonElement>(galleryActions, '.wae-download-all');
      expect(count.textContent).toBe(`${galleryImages.length} 张`);
      expect(downloadAll.querySelector('span')?.textContent).toBe('下载');
      expect(display(galleryActions)).toBe('flex');
      // 图集态：目录标题 / 目录操作区 / 分享操作区都让位给「← 返回 + 张数 + 下载」。
      expect(display(q(shadow, '.wae-head-title'))).toBe('none');
      expect(display(q(shadow, '.wae-browse-actions'))).toBe('none');
      expect(display(q(shadow, '.wae-share-actions'))).toBe('none');
      expect(display(q(shadow, '.wae-back'))).not.toBe('none');

      q<HTMLButtonElement>(shadow, '.wae-back').click();
      expect(panel.dataset.view).toBe('toc');
      expect(display(galleryActions)).toBe('none');
      expect(display(q(shadow, '.wae-head-title'))).not.toBe('none');
      expect(display(q(shadow, '.wae-browse-actions'))).not.toBe('none');
      expect(display(q(shadow, '.wae-back'))).toBe('none');
    } finally {
      handle.destroy();
    }
  });

  it('有 IntersectionObserver 时按需加载：初始只有 data-src，进入视口才设 src', () => {
    vi.mocked(extractArticleImages).mockReturnValue(galleryImages);
    const { shadow, handle } = mountPanel(3);
    let observer: FakeIntersectionObserver | undefined;
    try {
      // 挂载完成后再注入替身：目录滚动高亮同样用 IntersectionObserver，
      // 挂载时先走 jsdom 的回退分支，避免抢占图集的 observer 实例。
      vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();
      const items = Array.from(shadow.querySelectorAll<HTMLButtonElement>('.wae-gallery-item'));
      const imgs = items.map((item) => q<HTMLImageElement>(item, 'img'));

      // 还没进入视口：只挂 data-src，不请求图片。
      expect(imgs.map((img) => img.getAttribute('src'))).toEqual(galleryImages.map(() => null));
      expect(imgs.map((img) => img.getAttribute('data-src'))).toEqual(
        galleryImages.map((image) => image.src),
      );

      observer = FakeIntersectionObserver.instances[0];
      expect(observer).toBeDefined();
      expect(observer.observed).toEqual(items);

      // 进入视口才把 data-src 写给 src，并立刻取消该元素的观察。
      observer.trigger([items[0]]);
      expect(imgs[0].getAttribute('src')).toBe(galleryImages[0].src);
      expect(imgs[1].hasAttribute('src')).toBe(false);
      expect(observer.observed).toEqual(items.slice(1));

      // 未进入视口的回调不能触发加载。
      observer.trigger([items[1]], false);
      expect(imgs[1].hasAttribute('src')).toBe(false);
    } finally {
      handle.destroy();
    }
    // destroy 必须断开观察，避免面板销毁后回调继续动 DOM。
    expect(observer?.observed).toHaveLength(0);
  });

  it('没有可看的插图时显示错误，且留在目录视图', () => {
    vi.mocked(extractArticleImages).mockReturnValue([]);
    const { shadow, handle, panel } = mountPanel(3);
    try {
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();

      const errorBox = q(shadow, '.wae-error');
      expect(errorBox.hidden).toBe(false);
      expect(display(errorBox)).not.toBe('none');
      expect(errorBox.textContent).toContain('没有找到可看的插图');
      expect(panel.dataset.view).toBe('toc');
      expect(panel.classList.contains('wae-image-mode')).toBe(false);
      expect(q(shadow, '.wae-stage').classList.contains('wae-visible')).toBe(false);
      expect(shadow.querySelectorAll('.wae-gallery-item')).toHaveLength(0);

      // 「重试」必须重新提取图集，而不是转去生成分享图。
      expect(q(errorBox, '.wae-link').textContent).toBe('重试');
      vi.mocked(extractArticleImages).mockReturnValue(galleryImages);
      q<HTMLButtonElement>(errorBox, '.wae-link').click();
      expect(extractArticleImages).toHaveBeenCalledTimes(2);
      expect(panel.dataset.view).toBe('gallery');
      expect(shadow.querySelectorAll('.wae-gallery-item')).toHaveLength(galleryImages.length);
      expect(sendMessage).not.toHaveBeenCalled();
    } finally {
      handle.destroy();
    }
  });

  it('折叠后点图集自动展开', () => {
    vi.mocked(extractArticleImages).mockReturnValue(galleryImages);
    const { shadow, handle, panel } = mountPanel(3);
    try {
      const toggle = q<HTMLButtonElement>(shadow, '.wae-toggle');
      toggle.click();
      expect(panel.classList.contains('wae-collapsed')).toBe(true);
      expect(handle.isCollapsed()).toBe(true);

      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();

      expect(panel.classList.contains('wae-collapsed')).toBe(false);
      expect(handle.isCollapsed()).toBe(false);
      expect(toggle.textContent).toBe('收起');
      expect(panel.dataset.view).toBe('gallery');
    } finally {
      handle.destroy();
    }
  });

  it('折叠后点分享图同样自动展开', async () => {
    const { shadow, handle, panel } = mountPanel(3);
    try {
      q<HTMLButtonElement>(shadow, '.wae-toggle').click();
      expect(handle.isCollapsed()).toBe(true);

      q<HTMLButtonElement>(shadow, '.wae-share-btn').click();

      await vi.waitFor(() => expect(panel.dataset.view).toBe('share'));
      expect(panel.classList.contains('wae-collapsed')).toBe(false);
      expect(handle.isCollapsed()).toBe(false);
    } finally {
      handle.destroy();
    }
  });

  it('点插图放大：多图换页、方向键与 Esc 关闭', async () => {
    vi.mocked(extractArticleImages).mockReturnValue(galleryImages);
    const { shadow, handle, panel } = mountPanel(3);
    try {
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();
      const items = Array.from(shadow.querySelectorAll<HTMLButtonElement>('.wae-gallery-item'));
      items[0].click();

      const zoom = q(shadow, '.wae-zoom');
      const img = q<HTMLImageElement>(zoom, '.wae-zoom-img');
      const counter = q(zoom, '.wae-zoom-counter');
      expect(q(zoom, '.wae-zoom-prev')).not.toBeNull();
      expect(img.getAttribute('src')).toBe(galleryImages[0].src);
      expect(counter.textContent).toBe('1 / 4');

      q<HTMLButtonElement>(zoom, '.wae-zoom-next').click();
      expect(counter.textContent).toBe('2 / 4');
      expect(img.getAttribute('src')).toBe(galleryImages[1].src);

      // 键盘左右键与按钮等价（监听挂在 document 上）。
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
      expect(counter.textContent).toBe('3 / 4');
      expect(img.getAttribute('src')).toBe(galleryImages[2].src);

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
      expect(counter.textContent).toBe('2 / 4');

      q<HTMLButtonElement>(zoom, '.wae-zoom-prev').click();
      expect(counter.textContent).toBe('1 / 4');
      expect(img.getAttribute('src')).toBe(galleryImages[0].src);

      // Esc 只关闭放大层，图集视图保持打开；关闭有 420ms 兜底计时器。
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await vi.waitFor(() => expect(shadow.querySelector('.wae-zoom')).toBeNull());
      expect(panel.dataset.view).toBe('gallery');
    } finally {
      handle.destroy();
    }
  });

  it('分享图放大：单图不显示左右切换与计数器，点遮罩关闭', async () => {
    const { shadow, handle, panel } = mountPanel(3);
    try {
      q<HTMLButtonElement>(shadow, '.wae-share-btn').click();
      await vi.waitFor(() => expect(panel.dataset.view).toBe('share'));

      q<HTMLButtonElement>(shadow, '.wae-frame').click();
      const zoom = q(shadow, '.wae-zoom');
      expect(q<HTMLImageElement>(zoom, '.wae-zoom-img').getAttribute('src')).toBe('blob:mock');
      expect(q<HTMLElement>(zoom, '.wae-zoom-counter').style.display).toBe('none');
      expect(q<HTMLButtonElement>(zoom, '.wae-zoom-prev').style.display).toBe('none');
      expect(q<HTMLButtonElement>(zoom, '.wae-zoom-next').style.display).toBe('none');

      zoom.click();
      await vi.waitFor(() => expect(shadow.querySelector('.wae-zoom')).toBeNull());
    } finally {
      handle.destroy();
    }
  });
});

describe('createPanel：图集批量下载', () => {
  /** fetch 替身：ok + blob 的最小响应形状，blob.type 是扩展名推断的输入之一。 */
  const blobResponse = (type: string) => ({
    ok: true,
    blob: async () => new Blob(['x'], { type }),
  });

  /** 每条图链路是串行的 fetch → blob → 写文件/下载；把微任务队列跑空即可，不依赖计时。 */
  async function settle(): Promise<void> {
    for (let index = 0; index < 40; index += 1) await Promise.resolve();
  }

  const downloadAllBtn = (shadow: ShadowRoot): HTMLButtonElement =>
    q<HTMLButtonElement>(shadow, '.wae-download-all');
  const downloadLabel = (shadow: ShadowRoot): string =>
    downloadAllBtn(shadow).querySelector('span')?.textContent ?? '';

  const openGallery = (shadow: ShadowRoot): void => {
    q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();
  };

  beforeEach(() => {
    // 只接管下载反馈用的 setTimeout（1.6s 后恢复文案）。
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('无目录选择器时逐张 fetch → downloadBlob，文件名从 01 编号，结束后恢复「下载」', async () => {
    vi.mocked(extractArticleImages).mockReturnValue(galleryImages);
    const fetchMock = vi.fn(async (_src: string) => blobResponse('image/png'));
    vi.stubGlobal('fetch', fetchMock);
    // 显式去掉 File System Access API，走逐张下载回退分支。
    vi.stubGlobal('showDirectoryPicker', undefined);

    const { shadow, handle } = mountPanel(3);
    try {
      openGallery(shadow);
      const button = downloadAllBtn(shadow);
      button.click();

      // 请求还没回来就进入忙碌态：禁止重复点击，文案「下载中」。
      expect(button.disabled).toBe(true);
      expect(downloadLabel(shadow)).toBe('下载中');

      await settle();

      // 每张图各请求一次，顺序与图集一致。
      expect(fetchMock).toHaveBeenCalledTimes(galleryImages.length);
      expect(fetchMock.mock.calls.map(([src]) => src)).toEqual(
        galleryImages.map((image) => image.src),
      );
      expect(vi.mocked(downloadBlob)).toHaveBeenCalledTimes(galleryImages.length);
      expect(vi.mocked(downloadBlob).mock.calls.map(([, name]) => name)).toEqual([
        '公众号图集-01.png',
        '公众号图集-02.png',
        '公众号图集-03.png',
        '公众号图集-04.png',
      ]);

      expect(button.disabled).toBe(false);
      expect(downloadLabel(shadow)).toBe('已存4');
      // 短暂反馈结束后回到入口文案。
      await vi.advanceTimersByTimeAsync(1600);
      expect(downloadLabel(shadow)).toBe('下载');
      expect(q(shadow, '.wae-error').hidden).toBe(true);
    } finally {
      handle.destroy();
    }
  });

  it('有目录选择器时写入所选目录，文件名按 blob 类型推断扩展名', async () => {
    const images = galleryImages.slice(0, 3);
    vi.mocked(extractArticleImages).mockReturnValue(images);
    const types = ['image/png', 'image/webp', 'image/jpeg'];
    let call = 0;
    const fetchMock = vi.fn(async () => blobResponse(types[call++]));
    vi.stubGlobal('fetch', fetchMock);

    const files = new Map<string, Blob>();
    const getFileHandle = vi.fn(async (name: string) => ({
      createWritable: async () => ({
        write: async (data: Blob) => {
          files.set(name, data);
        },
        close: async () => undefined,
      }),
    }));
    const picker = vi.fn(async () => ({ getFileHandle }));
    vi.stubGlobal('showDirectoryPicker', picker);

    const { shadow, handle } = mountPanel(3);
    try {
      openGallery(shadow);
      downloadAllBtn(shadow).click();
      await settle();

      expect(picker).toHaveBeenCalledTimes(1);
      expect(picker).toHaveBeenCalledWith({ mode: 'readwrite' });
      expect(Array.from(files.keys())).toEqual(['01.png', '02.webp', '03.jpg']);
      expect(files.get('01.png')?.type).toBe('image/png');
      expect(files.get('02.webp')?.type).toBe('image/webp');
      expect(getFileHandle.mock.calls.map(([name]) => name)).toEqual([
        '01.png',
        '02.webp',
        '03.jpg',
      ]);
      // 写进目录后不再逐张弹浏览器下载。
      expect(downloadBlob).not.toHaveBeenCalled();
      expect(downloadLabel(shadow)).toBe('已存3');
    } finally {
      handle.destroy();
    }
  });

  it('用户取消目录选择：直接中止，不退回逐张下载', async () => {
    vi.mocked(extractArticleImages).mockReturnValue(galleryImages);
    const fetchMock = vi.fn(async () => blobResponse('image/png'));
    vi.stubGlobal('fetch', fetchMock);
    // 用户点「取消」时 picker 以 AbortError 拒绝。
    const picker = vi.fn(async () => {
      throw new Error('AbortError');
    });
    vi.stubGlobal('showDirectoryPicker', picker);

    const { shadow, handle } = mountPanel(3);
    try {
      openGallery(shadow);
      const button = downloadAllBtn(shadow);
      button.click();
      expect(button.disabled).toBe(true);
      expect(downloadLabel(shadow)).toBe('下载中');

      await settle();

      expect(picker).toHaveBeenCalledTimes(1);
      // 取消不等于「没有 File System API」：绝不能退回逐张弹下载。
      expect(fetchMock).not.toHaveBeenCalled();
      expect(downloadBlob).not.toHaveBeenCalled();
      // 中止后按钮必须恢复可点，文案回到「下载」，且不该报错。
      expect(button.disabled).toBe(false);
      expect(downloadLabel(shadow)).toBe('下载');
      expect(q(shadow, '.wae-error').hidden).toBe(true);
    } finally {
      handle.destroy();
    }
  });

  it('一张都没成功时显示「图片下载失败」错误条，按钮恢复可用', async () => {
    vi.mocked(extractArticleImages).mockReturnValue(galleryImages);
    const fetchMock = vi.fn(async () => ({ ok: false }));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('showDirectoryPicker', undefined);

    const { shadow, handle } = mountPanel(3);
    try {
      openGallery(shadow);
      const button = downloadAllBtn(shadow);
      button.click();
      await settle();

      expect(fetchMock).toHaveBeenCalledTimes(galleryImages.length);
      expect(downloadBlob).not.toHaveBeenCalled();

      const errorBox = q(shadow, '.wae-error');
      expect(errorBox.hidden).toBe(false);
      expect(display(errorBox)).not.toBe('none');
      expect(errorBox.textContent).toContain('图片下载失败，请稍后重试。');

      expect(button.disabled).toBe(false);
      await vi.advanceTimersByTimeAsync(1600);
      expect(downloadLabel(shadow)).toBe('下载');
    } finally {
      handle.destroy();
    }
  });

  it('单张失败被忽略：其余继续下载，只统计成功张数且不报错', async () => {
    vi.mocked(extractArticleImages).mockReturnValue(galleryImages);
    let call = 0;
    const fetchMock = vi.fn(async () => {
      const current = call++;
      return current === 1 ? { ok: false } : blobResponse('image/png');
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('showDirectoryPicker', undefined);

    const { shadow, handle } = mountPanel(3);
    try {
      openGallery(shadow);
      downloadAllBtn(shadow).click();
      await settle();

      // 坏的那张只是少存一张，后面的图片仍要继续。
      expect(fetchMock).toHaveBeenCalledTimes(galleryImages.length);
      expect(vi.mocked(downloadBlob)).toHaveBeenCalledTimes(galleryImages.length - 1);
      expect(downloadLabel(shadow)).toBe('已存3');
      expect(q(shadow, '.wae-error').hidden).toBe(true);
    } finally {
      handle.destroy();
    }
  });

  it('blob 类型缺失时按 URL 的 wx_fmt 推断扩展名', async () => {
    const urlImages: ArticleImage[] = [
      { src: 'https://mmbiz.qpic.cn/a?wx_fmt=png', alt: '' },
      { src: 'https://mmbiz.qpic.cn/b?wx_fmt=webp', alt: '' },
      { src: 'https://mmbiz.qpic.cn/c?wx_fmt=jpeg', alt: '' },
    ];
    vi.mocked(extractArticleImages).mockReturnValue(urlImages);
    const fetchMock = vi.fn(async () => blobResponse(''));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('showDirectoryPicker', undefined);

    const { shadow, handle } = mountPanel(3);
    try {
      openGallery(shadow);
      downloadAllBtn(shadow).click();
      await settle();

      expect(vi.mocked(downloadBlob).mock.calls.map(([, name]) => name)).toEqual([
        '公众号图集-01.png',
        '公众号图集-02.webp',
        // jpeg 无专用分支：与拿不到类型时一样退化为 jpg。
        '公众号图集-03.jpg',
      ]);
    } finally {
      handle.destroy();
    }
  });
});

describe('createPanel：分享图光栅化失败', () => {
  it.each([
    ['render-timeout', '分享图渲染超时，请重试。'],
    ['boom', '分享图渲染失败，请重试。'],
  ])('失败原因 %s → 提示「%s」，不进入图片态', async (message, expected) => {
    vi.mocked(rasterizePoster).mockRejectedValueOnce(new Error(message));
    const { shadow, handle, panel } = mountPanel(3);
    try {
      const shareBtn = q<HTMLButtonElement>(shadow, '.wae-share-btn');
      const errorBox = q(shadow, '.wae-error');
      shareBtn.click();

      await vi.waitFor(() => expect(errorBox.hidden).toBe(false));
      expect(errorBox.textContent).toContain(expected);
      expect(panel.classList.contains('wae-image-mode')).toBe(false);
      expect(q<HTMLImageElement>(shadow, '.wae-frame img').hasAttribute('src')).toBe(false);
      // 失败后必须解除 busy，否则用户永远点不了第二次；文案回到入口的「分享」。
      expect(shareBtn.disabled).toBe(false);
      expect(shareBtn.querySelector('span')?.textContent).toBe('分享');
      expect(q(errorBox, '.wae-link').textContent).toBe('重试');

      // 摘要已拿到，重试只需重新光栅化：不会再请求背景页。
      q<HTMLButtonElement>(errorBox, '.wae-link').click();
      await vi.waitFor(() => expect(panel.classList.contains('wae-image-mode')).toBe(true));
      expect(rasterizePoster).toHaveBeenCalledTimes(2);
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(q<HTMLImageElement>(shadow, '.wae-frame img').getAttribute('src')).toBe(
        'blob:mock-svg',
      );
    } finally {
      handle.destroy();
    }
  });
});

describe('createPanel：图集跟随页面懒加载补充', () => {
  const pageImage = (index: number): ArticleImage => ({
    src: `https://mmbiz.qpic.cn/page-${index}.png`,
    alt: `懒加载图 ${index}`,
  });

  const firstBatch: ArticleImage[] = [pageImage(1), pageImage(2)];
  const secondBatch: ArticleImage[] = [...firstBatch, pageImage(3)];
  const fourthBatch: ArticleImage[] = [...secondBatch, pageImage(4)];

  /**
   * 页面插入节点 → MutationObserver 回调在微任务里派发 → Panel 排入 400ms 防抖计时器。
   * 这里先把微任务跑完，调用方再推进假定时器，才能确定「防抖已开始计时」。
   */
  async function pageMutated(): Promise<void> {
    document.body.append(document.createElement('div'));
    await Promise.resolve();
    await Promise.resolve();
  }

  const galleryGrid = (shadow: ShadowRoot): HTMLElement => q<HTMLElement>(shadow, '.wae-gallery');
  const galleryItems = (shadow: ShadowRoot): HTMLElement[] =>
    Array.from(shadow.querySelectorAll<HTMLElement>('.wae-gallery-item'));
  const galleryImagesIn = (shadow: ShadowRoot): HTMLImageElement[] =>
    Array.from(shadow.querySelectorAll<HTMLImageElement>('.wae-gallery-item img'));
  const viewCount = (shadow: ShadowRoot): string =>
    q(shadow, '.wae-gallery-count').textContent ?? '';

  /**
   * jsdom 不会在 replaceChildren 清空内容时把 scrollTop 夹回 0。增量更新本身不重建、
   * 不调用 replaceChildren，滚动位置应当原样保留；这个替身同时充当「是否退回全量重建」
   * 的探针：一旦重新 replaceChildren，scrollTop 会被这里归零，断言随即失败。
   */
  function emulateBrowserScrollClamp(element: HTMLElement): () => number {
    let value = element.scrollTop;
    const replaceChildren = element.replaceChildren.bind(element);
    Object.defineProperty(element, 'scrollTop', {
      configurable: true,
      get: () => value,
      set: (next: number) => {
        value = next;
      },
    });
    element.replaceChildren = (...nodes: (Node | string)[]) => {
      value = 0;
      replaceChildren(...nodes);
    };
    return () => value;
  }

  beforeEach(() => {
    // 只接管防抖用的 setTimeout / clearTimeout：rAF 仍走本文件的同步替身，
    // MutationObserver 的微任务也不受假定时器影响。
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const mocked = vi.mocked(extractArticleImages);
    mocked.mockReset();
    mocked.mockReturnValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('图集打开后页面又挂出图片：防抖 400ms 后自动补充网格与张数', async () => {
    const mocked = vi.mocked(extractArticleImages);
    mocked.mockReturnValueOnce(firstBatch).mockReturnValue(fourthBatch);

    const { shadow, handle, panel } = mountPanel(3);
    try {
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();
      expect(panel.dataset.view).toBe('gallery');
      expect(galleryItems(shadow)).toHaveLength(2);
      expect(viewCount(shadow)).toBe('2 张');

      await pageMutated();
      // 防抖窗口内不应重新提取，避免懒加载连续插图时反复重建。
      await vi.advanceTimersByTimeAsync(399);
      expect(mocked).toHaveBeenCalledTimes(1);
      expect(galleryItems(shadow)).toHaveLength(2);

      await vi.advanceTimersByTimeAsync(2);
      expect(mocked).toHaveBeenCalledTimes(2);
      expect(galleryItems(shadow)).toHaveLength(fourthBatch.length);
      expect(viewCount(shadow)).toBe('4 张');
      // 新补充的图仍按原顺序追加在末尾。
      expect(galleryImagesIn(shadow).map((img) => img.dataset.src)).toEqual(
        fourthBatch.map((image) => image.src),
      );
    } finally {
      handle.destroy();
    }
  });

  it('连续两次页面变化只补充一次（新的变化重置防抖计时）', async () => {
    const mocked = vi.mocked(extractArticleImages);
    mocked.mockReturnValueOnce(firstBatch).mockReturnValue(fourthBatch);

    const { shadow, handle } = mountPanel(3);
    try {
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();
      expect(galleryItems(shadow)).toHaveLength(2);

      await pageMutated();
      await vi.advanceTimersByTimeAsync(300);
      // 第二次变化落在防抖窗口内：必须清空前一次计时，否则会提前同步。
      await pageMutated();
      await vi.advanceTimersByTimeAsync(399);
      expect(mocked).toHaveBeenCalledTimes(1);
      expect(galleryItems(shadow)).toHaveLength(2);

      await vi.advanceTimersByTimeAsync(2);
      expect(mocked).toHaveBeenCalledTimes(2);
      expect(galleryItems(shadow)).toHaveLength(fourthBatch.length);
    } finally {
      handle.destroy();
    }
  });

  it('只对 data-src / src / data-type 的属性变化触发补充', async () => {
    const mocked = vi.mocked(extractArticleImages);
    mocked.mockReturnValue(firstBatch);

    const { shadow, handle } = mountPanel(3);
    try {
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();
      expect(mocked).toHaveBeenCalledTimes(1);

      // class 不在 attributeFilter 里：页面改样式类不应触发重新提取。
      q<HTMLElement>(document.body, '#js_content h2').className = 'highlight';
      await Promise.resolve();
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(450);
      expect(mocked).toHaveBeenCalledTimes(1);

      // data-src 是懒加载信号：必须触发一次补充。
      q<HTMLElement>(document.body, '#js_content h2').setAttribute(
        'data-src',
        'https://mmbiz.qpic.cn/page-9.png',
      );
      await Promise.resolve();
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(450);
      expect(mocked).toHaveBeenCalledTimes(2);
    } finally {
      handle.destroy();
    }
  });

  it('目录视图不监听页面变化：关闭图集后 mutation 不再提取，重开图集取最新数据', async () => {
    const mocked = vi.mocked(extractArticleImages);
    mocked.mockReturnValueOnce(firstBatch).mockReturnValue(fourthBatch);

    const { shadow, handle, panel } = mountPanel(3);
    try {
      // 1. 打开图集：2 张，页面观察随之启动。
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();
      expect(galleryItems(shadow)).toHaveLength(2);
      expect(viewCount(shadow)).toBe('2 张');
      expect(mocked).toHaveBeenCalledTimes(1);

      // 2. 返回目录：观察停止。
      q<HTMLButtonElement>(shadow, '.wae-back').click();
      expect(panel.dataset.view).toBe('toc');

      // 3. 页面继续挂图，并在目录视图下等满一个防抖窗口。
      mocked.mockReturnValue(fourthBatch);
      await pageMutated();
      await vi.advanceTimersByTimeAsync(450);

      // 4. 已断开：这次 mutation 不产生提取；网格保持关闭图集时的内容，
      //    不会在目录视图下被补充（closeView 不清空网格，故仍是 2 项）。
      expect(mocked).toHaveBeenCalledTimes(1);
      expect(galleryItems(shadow)).toHaveLength(2);
      expect(viewCount(shadow)).toBe('2 张');

      // 5. 重开图集：runGallery 重新提取，拿到的就是最新的 4 张。
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();
      expect(mocked).toHaveBeenCalledTimes(2);
      expect(galleryItems(shadow)).toHaveLength(fourthBatch.length);
      expect(viewCount(shadow)).toBe('4 张');
    } finally {
      handle.destroy();
    }
  });

  it('图集打开期间监听页面变化，返回目录后断开并清掉待触发的同步（start/stop 成对）', async () => {
    const mocked = vi.mocked(extractArticleImages);
    mocked.mockReturnValue(firstBatch);

    const { shadow, handle, panel } = mountPanel(3);
    try {
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();
      expect(mocked).toHaveBeenCalledTimes(1);

      // 打开期间：页面变化 → 防抖后提取一次。
      await pageMutated();
      await vi.advanceTimersByTimeAsync(450);
      expect(mocked).toHaveBeenCalledTimes(2);

      // 打开期间又变化，但在防抖到点前返回目录：待触发的计时器必须被清掉。
      await pageMutated();
      await vi.advanceTimersByTimeAsync(399);
      expect(mocked).toHaveBeenCalledTimes(2);
      q<HTMLButtonElement>(shadow, '.wae-back').click();
      expect(panel.dataset.view).toBe('toc');
      await vi.advanceTimersByTimeAsync(450);
      expect(mocked).toHaveBeenCalledTimes(2);

      // 目录视图下继续变化：不再提取。
      await pageMutated();
      await vi.advanceTimersByTimeAsync(450);
      expect(mocked).toHaveBeenCalledTimes(2);

      // 重新打开图集：观察随 runGallery 再次启动并立刻重新提取。
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();
      expect(mocked).toHaveBeenCalledTimes(3);
    } finally {
      handle.destroy();
    }
  });

  it('从图集返回目录后再补充：只更新缓存，重开图集才换新数据', async () => {
    const mocked = vi.mocked(extractArticleImages);
    mocked.mockReturnValue(firstBatch);

    const { shadow, handle, panel } = mountPanel(3);
    try {
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();
      expect(galleryItems(shadow)).toHaveLength(2);

      q<HTMLButtonElement>(shadow, '.wae-back').click();
      expect(panel.dataset.view).toBe('toc');

      mocked.mockReturnValue(fourthBatch);
      await pageMutated();
      await vi.advanceTimersByTimeAsync(450);

      // 已有网格也不能在目录视图里被替换，张数同样保持上次打开时的值。
      expect(galleryItems(shadow)).toHaveLength(2);
      expect(viewCount(shadow)).toBe('2 张');
      expect(panel.dataset.view).toBe('toc');

      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();
      expect(galleryItems(shadow)).toHaveLength(fourthBatch.length);
      expect(viewCount(shadow)).toBe('4 张');
    } finally {
      handle.destroy();
    }
  });

  it('长度相同但 src 顺序变化时仍要按新顺序重排（判等不能只看数量）', async () => {
    const mocked = vi.mocked(extractArticleImages);
    // 页面换了图：数量不变，但顺序变成「第二张、第一张」。
    mocked
      .mockReturnValueOnce(firstBatch)
      .mockReturnValue([firstBatch[1], firstBatch[0]]);

    const { shadow, handle } = mountPanel(3);
    try {
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();
      expect(galleryImagesIn(shadow).map((img) => img.dataset.src)).toEqual(
        firstBatch.map((image) => image.src),
      );

      await pageMutated();
      await vi.advanceTimersByTimeAsync(450);

      expect(mocked).toHaveBeenCalledTimes(2);
      expect(galleryImagesIn(shadow).map((img) => img.dataset.src)).toEqual([
        firstBatch[1].src,
        firstBatch[0].src,
      ]);
      expect(viewCount(shadow)).toBe('2 张');
    } finally {
      handle.destroy();
    }
  });

  it('补充结果与缓存一致时不重建网格', async () => {
    const mocked = vi.mocked(extractArticleImages);
    // 每次返回全新对象/数组：只能按「长度 + 每项 src 顺序」判等，靠引用相等会误判为变化。
    mocked.mockImplementation(() => firstBatch.map((image) => ({ ...image })));

    const { shadow, handle } = mountPanel(3);
    try {
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();
      const grid = galleryGrid(shadow);
      const firstItem = grid.firstElementChild;
      expect(firstItem).not.toBeNull();

      await pageMutated();
      await vi.advanceTimersByTimeAsync(450);

      expect(mocked).toHaveBeenCalledTimes(2);
      // 同一个节点仍在原位 → 网格没有被 replaceChildren 重建。
      expect(grid.firstElementChild).toBe(firstItem);
      expect(galleryItems(shadow)).toHaveLength(2);
    } finally {
      handle.destroy();
    }
  });

  it('补充走增量 diff：已有项原地保留、新图懒加载、observer 复用', async () => {
    const mocked = vi.mocked(extractArticleImages);
    mocked.mockReturnValueOnce(firstBatch).mockReturnValue(secondBatch);

    const { shadow, handle } = mountPanel(3);
    try {
      // 目录滚动高亮在挂载时已走无 IO 回退；此刻再注入替身，只影响图集。
      vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();

      const grid = galleryGrid(shadow);
      const items = galleryItems(shadow);
      const images = galleryImagesIn(shadow);
      expect(images.map((img) => img.getAttribute('src'))).toEqual([null, null]);
      const observer = FakeIntersectionObserver.instances[0];
      expect(observer).toBeDefined();
      expect(observer.observed).toHaveLength(2);

      // 第一张进入视口：拿到 src，并被取消观察。
      observer.trigger([items[0]]);
      expect(images[0].getAttribute('src')).toBe(firstBatch[0].src);
      expect(observer.observed).toEqual([items[1]]);

      const scrollTop = emulateBrowserScrollClamp(grid);
      grid.scrollTop = 120;

      await pageMutated();
      await vi.advanceTimersByTimeAsync(450);

      const nextItems = galleryItems(shadow);
      const nextImages = galleryImagesIn(shadow);
      expect(nextItems).toHaveLength(3);

      // 1. 已有格子原地保留：节点与内部 img 都是同一引用，没有被 remove / 重建。
      expect(grid.firstElementChild).toBe(items[0]);
      expect(nextItems[0]).toBe(items[0]);
      expect(nextItems[1]).toBe(items[1]);
      expect(nextImages[0]).toBe(images[0]);
      expect(nextImages[1]).toBe(images[1]);

      // 2. 已加载的图保持 src，且没有被重新 observe（否则会重复请求）。
      expect(nextImages[0].getAttribute('src')).toBe(firstBatch[0].src);
      expect(observer.observed).not.toContain(items[0]);

      // 3. 新增的那张只有 data-src，并进入观察队列等视口。
      expect(nextImages[2].hasAttribute('src')).toBe(false);
      expect(nextImages[2].getAttribute('data-src')).toBe(secondBatch[2].src);
      // 观察集合 = 未加载的第二张 + 新增的一张，第一张不在其中。
      expect(observer.observed).toEqual([items[1], nextItems[2]]);

      // 4. 观察器只在首次 updateGallery 创建一次，之后复用。
      expect(FakeIntersectionObserver.instances).toHaveLength(1);

      // 增量更新不重建，滚动位置天然保留（若退回全量重建，替身会把它归零）。
      expect(scrollTop()).toBe(120);
    } finally {
      handle.destroy();
    }
  });

  it('新增图出现在中间时按顺序插入，已有项原地不动', async () => {
    const mocked = vi.mocked(extractArticleImages);
    const withMiddle: ArticleImage[] = [firstBatch[0], pageImage(9), firstBatch[1]];
    mocked.mockReturnValueOnce(firstBatch).mockReturnValue(withMiddle);

    const { shadow, handle } = mountPanel(3);
    try {
      vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();

      const items = galleryItems(shadow);

      await pageMutated();
      await vi.advanceTimersByTimeAsync(450);

      const next = galleryItems(shadow);
      expect(next).toHaveLength(3);
      expect(next.map((item) => item.dataset.src)).toEqual(
        withMiddle.map((image) => image.src),
      );
      // 已有两张仍是原节点，只把新图插到它们中间。
      expect(next[0]).toBe(items[0]);
      expect(next[2]).toBe(items[1]);
      expect(next[1]).not.toBe(items[0]);
      expect(next[1]).not.toBe(items[1]);

      // 新图被观察；复用同一个观察器，已有项没有被重复 observe。
      const observer = FakeIntersectionObserver.instances[0];
      expect(FakeIntersectionObserver.instances).toHaveLength(1);
      expect(observer.observed).toHaveLength(3);
      expect(observer.observed).toContain(next[1]);
    } finally {
      handle.destroy();
    }
  });

  it('页面撤掉图片时增量移除对应格子，其余节点原地保留', async () => {
    const mocked = vi.mocked(extractArticleImages);
    const remaining = fourthBatch.slice(1);
    mocked.mockReturnValueOnce(fourthBatch).mockReturnValue(remaining);

    const { shadow, handle } = mountPanel(3);
    try {
      vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();

      const grid = galleryGrid(shadow);
      const before = galleryItems(shadow);
      expect(before).toHaveLength(4);

      await pageMutated();
      await vi.advanceTimersByTimeAsync(450);

      const after = galleryItems(shadow);
      expect(after).toHaveLength(3);
      expect(after.map((item) => item.dataset.src)).toEqual(
        remaining.map((image) => image.src),
      );

      // 消失的第一张被移除，其余三张仍是原节点、顺序不变。
      expect(grid.contains(before[0])).toBe(false);
      expect(before[0].isConnected).toBe(false);
      expect(after[0]).toBe(before[1]);
      expect(after[1]).toBe(before[2]);
      expect(after[2]).toBe(before[3]);
      expect(viewCount(shadow)).toBe('3 张');
      // 移除不重建观察器。
      expect(FakeIntersectionObserver.instances).toHaveLength(1);
    } finally {
      handle.destroy();
    }
  });

  it('移除首图后，无 alt 项的序号兜底文案按新顺序刷新', async () => {
    const mocked = vi.mocked(extractArticleImages);
    const images: ArticleImage[] = [1, 2, 3, 4].map((index) => ({
      src: pageImage(index).src,
      alt: '',
    }));
    mocked.mockReturnValueOnce(images).mockReturnValue(images.slice(1));

    const { shadow, handle } = mountPanel(3);
    try {
      vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();

      const before = galleryItems(shadow);
      expect(before.map((item) => item.getAttribute('aria-label'))).toEqual([
        '第 1 张图',
        '第 2 张图',
        '第 3 张图',
        '第 4 张图',
      ]);

      await pageMutated();
      await vi.advanceTimersByTimeAsync(450);

      const after = galleryItems(shadow);
      expect(after).toHaveLength(3);
      // 增量保留的旧节点必须按新位置重写序号，否则读屏会播报旧序号（第 2/3/4 张）。
      expect(after.map((item) => item.getAttribute('aria-label'))).toEqual([
        '第 1 张图',
        '第 2 张图',
        '第 3 张图',
      ]);
      // 是原地改写，不是重建节点。
      expect(after[0]).toBe(before[1]);
      expect(after[1]).toBe(before[2]);
      expect(after[2]).toBe(before[3]);
    } finally {
      handle.destroy();
    }
  });

  it('有 alt 的项不写序号兜底文案，无 alt 项照常刷新', async () => {
    const mocked = vi.mocked(extractArticleImages);
    const images: ArticleImage[] = [
      { src: pageImage(1).src, alt: '' },
      { src: pageImage(2).src, alt: '封面' },
      { src: pageImage(3).src, alt: '' },
    ];
    mocked.mockReturnValueOnce(images).mockReturnValue(images.slice(1));

    const { shadow, handle } = mountPanel(3);
    try {
      vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();

      const before = galleryItems(shadow);
      expect(before.map((item) => item.getAttribute('aria-label'))).toEqual([
        '第 1 张图',
        '封面',
        '第 3 张图',
      ]);

      await pageMutated();
      await vi.advanceTimersByTimeAsync(450);

      const after = galleryItems(shadow);
      // 有 alt 的项保持作者文案，不能被序号兜底覆盖；无 alt 的项按新位置变为第 2 张。
      expect(after.map((item) => item.getAttribute('aria-label'))).toEqual([
        '封面',
        '第 2 张图',
      ]);
      expect(after[0]).toBe(before[1]);
    } finally {
      handle.destroy();
    }
  });

  it('移除项时取消观察，观察器继续复用', async () => {
    const mocked = vi.mocked(extractArticleImages);
    mocked.mockReturnValueOnce(fourthBatch).mockReturnValue(fourthBatch.slice(1));

    const { shadow, handle } = mountPanel(3);
    try {
      vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();

      const observer = FakeIntersectionObserver.instances[0];
      const before = galleryItems(shadow);
      expect(observer.observed).toEqual(before);

      await pageMutated();
      await vi.advanceTimersByTimeAsync(450);

      const after = galleryItems(shadow);
      // 被移除的 item 必须先 unobserve，否则复用的观察集合会随页面增删无限累积。
      expect(observer.observed).not.toContain(before[0]);
      expect(observer.observed).toEqual([before[1], before[2], before[3]]);
      expect(after[0]).toBe(before[1]);
      // 移除 + 剩余项刷新不重建观察器。
      expect(FakeIntersectionObserver.instances).toHaveLength(1);
    } finally {
      handle.destroy();
    }
  });

  it('图片 load 后加 .wae-loaded 淡入', () => {
    const mocked = vi.mocked(extractArticleImages);
    mocked.mockReturnValueOnce(firstBatch);

    const { shadow, handle } = mountPanel(3);
    try {
      vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();

      const img = galleryImagesIn(shadow)[0];
      expect(img.classList.contains('wae-loaded')).toBe(false);
      expect(getComputedStyle(img).opacity).toBe('0');

      img.dispatchEvent(new Event('load'));

      expect(img.classList.contains('wae-loaded')).toBe(true);
      expect(getComputedStyle(img).opacity).toBe('1');
    } finally {
      handle.destroy();
    }
  });

  it('destroy 断开页面观察并清掉待触发的防抖计时器', async () => {
    const mocked = vi.mocked(extractArticleImages);
    mocked.mockReturnValue(firstBatch);

    const { shadow, handle } = mountPanel(3);
    let destroyed = false;
    try {
      q<HTMLButtonElement>(shadow, '.wae-gallery-btn').click();
      expect(mocked).toHaveBeenCalledTimes(1);

      // 页面变化已排队、但 400ms 防抖还没到点时销毁。
      await pageMutated();
      await vi.advanceTimersByTimeAsync(399);
      expect(mocked).toHaveBeenCalledTimes(1);

      handle.destroy();
      destroyed = true;

      // 销毁后的页面变化不应再触发提取，之前排队的计时器也不能补跑。
      await pageMutated();
      await vi.advanceTimersByTimeAsync(1000);

      expect(mocked).toHaveBeenCalledTimes(1);
      expect(shadow.querySelector('.wae-wrap')).toBeNull();
    } finally {
      if (!destroyed) handle.destroy();
    }
  });
});

describe('createPanel：一级目录自动编号', () => {
  it('无编号文章：一级项按顺序补零编号，二级项保持纯文本且不占号', () => {
    const { shadow, handle, entries } = mountEntries([
      { level: 2, text: '前言' },
      { level: 3, text: '本文结构' },
      { level: 2, text: '准备工作' },
      { level: 2, text: '核心方法' },
      { level: 3, text: '参数说明' },
      { level: 2, text: '实践案例' },
      { level: 2, text: '总结' },
    ]);
    // jsdom 没有 scrollIntoView：按元素各挂一个 spy，才能确认点的是哪一项。
    const scrollMocks = entries.map(() => vi.fn());
    entries.forEach((entry, index) => {
      entry.element.scrollIntoView = scrollMocks[index];
    });
    try {
      const links = Array.from(shadow.querySelectorAll<HTMLElement>('.wae-toc-item'));
      expect(links).toHaveLength(7);

      const nums = Array.from(shadow.querySelectorAll<HTMLElement>('.wae-toc-num'));
      expect(nums.map((num) => num.textContent)).toEqual(['01', '02', '03', '04', '05']);

      const texts = Array.from(shadow.querySelectorAll<HTMLElement>('.wae-toc-text'));
      expect(texts.map((text) => text.textContent)).toEqual([
        '前言',
        '准备工作',
        '核心方法',
        '实践案例',
        '总结',
      ]);

      // 一级项结构固定为「序号 + 文本」，序号在前。
      expect(Array.from(links[0].children)).toEqual([nums[0], texts[0]]);
      expect(links[0].textContent).toBe('01前言');

      // 二级项只有纯文本：不包 span、不带序号，也不消耗编号。
      const subs = links.filter((link) => link.dataset.level === '3');
      expect(subs.map((sub) => sub.textContent)).toEqual(['本文结构', '参数说明']);
      expect(subs.map((sub) => sub.childElementCount)).toEqual([0, 0]);
      expect(subs.every((sub) => sub.querySelector('.wae-toc-num') === null)).toBe(true);

      // 带序号的一级项仍可点击滚动到对应章节。
      links[2].click();
      expect(scrollMocks[2]).toHaveBeenCalledTimes(1);
      expect(scrollMocks[2]).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
      expect(scrollMocks[0]).not.toHaveBeenCalled();
      expect(scrollMocks[3]).not.toHaveBeenCalled();
    } finally {
      handle.destroy();
    }
  });

  it('标题自带编号（一、二、）：不叠加自动序号，目录项保持原样文本', () => {
    const { shadow, handle } = mountEntries([
      { level: 2, text: '一、安装' },
      { level: 3, text: '环境准备' },
      { level: 2, text: '二、认识界面' },
    ]);
    try {
      // 自带编号时不应出现任何序号/文本包装节点。
      expect(shadow.querySelectorAll('.wae-toc-num')).toHaveLength(0);
      expect(shadow.querySelectorAll('.wae-toc-text')).toHaveLength(0);

      const items = Array.from(shadow.querySelectorAll<HTMLElement>('.wae-toc-item'));
      expect(items.map((item) => item.textContent)).toEqual(['一、安装', '环境准备', '二、认识界面']);
      expect(items.map((item) => item.childElementCount)).toEqual([0, 0, 0]);
    } finally {
      handle.destroy();
    }
  });

  it('「01 前言」式两位数字 + 空格编号：不叠加序号，不出现「01 01 前言」', () => {
    const { shadow, handle } = mountEntries([
      { level: 2, text: '01 前言' },
      { level: 3, text: '背景说明' },
      { level: 2, text: '02 方法' },
    ]);
    try {
      // 作者已用「01 / 02」自己编号，不能再叠加一次。
      expect(shadow.querySelectorAll('.wae-toc-num')).toHaveLength(0);
      expect(shadow.querySelectorAll('.wae-toc-text')).toHaveLength(0);

      const items = Array.from(shadow.querySelectorAll<HTMLElement>('.wae-toc-item'));
      expect(items.map((item) => item.textContent)).toEqual(['01 前言', '背景说明', '02 方法']);
      expect(items[0].textContent).not.toBe('0101 前言');
      expect(items.map((item) => item.childElementCount)).toEqual([0, 0, 0]);
    } finally {
      handle.destroy();
    }
  });
});
