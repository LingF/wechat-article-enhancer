import { afterEach, describe, expect, it, vi } from 'vitest';

import { RENDER_TIMEOUT_MS } from '@/shared/constants';
import {
  animatedPosterSvg,
  rasterizePoster,
  staticPosterSvg,
  withRenderTimeout,
} from '@/share/render-image';

const INPUT = {
  title: '文章标题',
  summary: '一句核心观点。',
  author: '增长实验室',
  at: new Date(2026, 11, 11).getTime(),
  url: 'https://mp.weixin.qq.com/s/test',
};

/** jsdom 没有 canvas 2d，也没有真正的图片解码：用最小替身观察调用。 */
class FakeImage {
  static created: FakeImage[] = [];
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  src = '';

  constructor() {
    FakeImage.created.push(this);
  }
}

const drawImage = vi.fn();
const originalGetContext = HTMLCanvasElement.prototype.getContext;

function stubCanvas(): void {
  HTMLCanvasElement.prototype.getContext = vi.fn(
    () => ({ drawImage }) as unknown as CanvasRenderingContext2D,
  ) as unknown as HTMLCanvasElement['getContext'];
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  FakeImage.created = [];
  drawImage.mockReset();
});

describe('staticPosterSvg / animatedPosterSvg', () => {
  it('静态源不含动效，动态源含 keyframes，二者布局一致', () => {
    const still = staticPosterSvg(INPUT);
    const animated = animatedPosterSvg(INPUT);

    expect(still.svg).not.toContain('@keyframes');
    expect(still.svg).not.toContain('<style>');
    expect(animated.svg).toContain('@keyframes');
    expect(animated.svg).toContain('<style>');

    expect(still.layout.width).toBe(1080);
    expect(still.layout.height).toBe(1440);
    expect(animated.layout.footerText).toBe(still.layout.footerText);
    expect(animated.layout.titleLines).toEqual(still.layout.titleLines);
  });

  it('两个入口都把 animate 固定死，调用方无法传入相反值', () => {
    // 公开签名没有 animate 字段；即使硬塞也以函数语义为准。
    const still = staticPosterSvg({ ...INPUT, animate: true } as never);
    const animated = animatedPosterSvg({ ...INPUT, animate: false } as never);

    expect(still.svg).not.toContain('@keyframes');
    expect(animated.svg).toContain('@keyframes');
  });
});

describe('rasterizePoster', () => {
  it('用 data URI 加载静态 SVG，按 2x 像素密度绘制到 canvas', async () => {
    stubCanvas();
    vi.stubGlobal('Image', FakeImage);

    const promise = rasterizePoster(INPUT);
    const image = FakeImage.created[0];
    expect(image).toBeDefined();
    expect(image.src.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    expect(decodeURIComponent(image.src.split(',')[1])).not.toContain('@keyframes');

    image.onload?.();
    const result = await promise;

    expect(result.layout.width).toBe(1080);
    expect(result.layout.height).toBe(1440);
    expect(result.svg).toBe(staticPosterSvg(INPUT).svg);
    expect(result.canvas.width).toBe(2160);
    expect(result.canvas.height).toBe(2880);
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledWith(image, 0, 0, 2160, 2880);
  });

  it('图片加载失败时 reject「svg rasterize failed」，不产出 canvas', async () => {
    stubCanvas();
    vi.stubGlobal('Image', FakeImage);

    const promise = rasterizePoster(INPUT);
    FakeImage.created[0].onerror?.();

    await expect(promise).rejects.toThrow('svg rasterize failed');
    expect(drawImage).not.toHaveBeenCalled();
  });

  it('拿不到 2d context 时 reject，而不是静默产出空图', async () => {
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => null,
    ) as unknown as HTMLCanvasElement['getContext'];
    vi.stubGlobal('Image', FakeImage);

    const promise = rasterizePoster(INPUT);
    FakeImage.created[0].onload?.();

    await expect(promise).rejects.toThrow('canvas 2d context unavailable');
    expect(drawImage).not.toHaveBeenCalled();
  });
});

describe('withRenderTimeout', () => {
  it('同步任务：直接返回结果', async () => {
    await expect(withRenderTimeout(() => 42, 1000)).resolves.toBe(42);
  });

  it('异步任务：等待并返回结果', async () => {
    await expect(withRenderTimeout(() => Promise.resolve('done'), 1000)).resolves.toBe('done');
    await expect(withRenderTimeout(() => rasterizePosterLike(), 1000)).resolves.toBe('svg');
  });

  it('同步抛错也变成 reject，并清除定时器', async () => {
    vi.useFakeTimers();

    await expect(
      withRenderTimeout(() => {
        throw new Error('boom');
      }, 1000),
    ).rejects.toThrow('boom');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('超时 reject Error("render-timeout")，默认超时取 RENDER_TIMEOUT_MS', async () => {
    vi.useFakeTimers();
    const promise = withRenderTimeout(() => new Promise<never>(() => {}));
    const assertion = expect(promise).rejects.toThrow('render-timeout');

    await vi.advanceTimersByTimeAsync(RENDER_TIMEOUT_MS - 1);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('任务先完成时不再触发超时，也不留下定时器', async () => {
    vi.useFakeTimers();
    const promise = withRenderTimeout(() => 'fast', 1000);

    await expect(promise).resolves.toBe('fast');
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(5000);
  });
});

/** 模拟「异步任务」的最小子集，避免在 withRenderTimeout 用例里再依赖 canvas。 */
async function rasterizePosterLike(): Promise<string> {
  await Promise.resolve();
  return 'svg';
}