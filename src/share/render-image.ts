/**
 * 分享图光栅化：以 SVG 为唯一视觉源（见 poster-svg.ts），导出 PNG。
 * 动效只存在于侧边栏内联 SVG；复制/下载/放大一律用静态 PNG，保证视觉与首帧一致。
 */

import { RENDER_TIMEOUT_MS } from '../shared/constants';
import { buildPosterSvg, posterSvgDataUrl } from './poster-svg';
import type { ShareLayout } from './layout';

export interface ShareRenderInput {
  title: string;
  summary: string;
  author?: string;
  /** 生成时间；缺省用当前时间。 */
  at?: number;
  url: string;
  width?: number;
  height?: number;
}

export interface ShareRenderResult {
  canvas: HTMLCanvasElement;
  layout: ShareLayout;
  /** 静态 SVG（无动画），供调试/未来导出使用。 */
  svg: string;
}

const SCALE = 2;

/** 静态 SVG 源（无动画），用于光栅化。 */
export function staticPosterSvg(input: ShareRenderInput): { svg: string; layout: ShareLayout } {
  return buildPosterSvg({ ...input, animate: false });
}

/** 动态 SVG 源（CSS @keyframes），用于侧边栏内联播放。 */
export function animatedPosterSvg(input: ShareRenderInput): { svg: string; layout: ShareLayout } {
  return buildPosterSvg({ ...input, animate: true });
}

/** 把 SVG 光栅化成 canvas（2x 像素密度）。 */
export async function rasterizePoster(input: ShareRenderInput): Promise<ShareRenderResult> {
  const { svg, layout } = staticPosterSvg(input);
  const image = await loadSvgImage(posterSvgDataUrl(svg));

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(layout.width * SCALE);
  canvas.height = Math.round(layout.height * SCALE);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

  return { canvas, layout, svg };
}

function loadSvgImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('svg rasterize failed'));
    image.src = url;
  });
}

/** 渲染超时包装：支持同步与异步任务；超时抛错，由调用方映射为 E_RENDER。 */
export function withRenderTimeout<T>(
  task: () => T | Promise<T>,
  timeoutMs: number = RENDER_TIMEOUT_MS,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('render-timeout')), timeoutMs);
    Promise.resolve()
      .then(task)
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch((error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      });
  });
}