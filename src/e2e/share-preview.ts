/** 分享图预览：在真实浏览器里渲染动态 SVG 与静态 PNG，供截图/像素检查。 */

import { animatedPosterSvg, rasterizePoster } from '../share/render-image';
import { posterSvgDataUrl } from '../share/poster-svg';

const SAMPLE = {
  title: '为什么读长文要有目录',
  summary:
    '长文阅读的痛点不是文字多，而是缺结构。目录把注意力预算显式化，让人先建立骨架再决定投入深度；分享图则把文章压缩成一张可转发的卡片。',
  author: '认知实验室',
  url: 'https://mp.weixin.qq.com/s/JQ46HMbVTNYUWl6LHPBQ',
};

const shell = document.createElement('div');
shell.style.cssText = 'padding:24px;background:#eef1f6;min-height:100vh;font-family:-apple-system,sans-serif;';

const note = document.createElement('p');
note.style.cssText = 'text-align:center;color:#5b6472;font-size:13px;margin:0 0 12px;';

const { svg } = animatedPosterSvg(SAMPLE);
const animated = document.createElement('img');
animated.src = posterSvgDataUrl(svg);
animated.style.cssText = 'width:320px;height:auto;display:block;margin:0 auto 16px;border:1px solid #e2e8f5;';

// 采集「刚加载完」与 260ms 后两帧，用于证明入场动画确实播放过（而不是一直静止）。
(
  window as unknown as { __waeAnim: { ready: boolean; diffRatio: number } }
).__waeAnim = { ready: false, diffRatio: 0 };

animated.addEventListener('load', () => {
  const grab = (): Uint8ClampedArray => {
    const canvas = document.createElement('canvas');
    canvas.width = 270;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d');
    ctx.drawImage(animated, 0, 0, 270, 360);
    return ctx.getImageData(0, 0, 270, 360).data;
  };
  try {
    const first = grab();
    window.setTimeout(() => {
      const second = grab();
      let diff = 0;
      for (let i = 0; i < first.length; i += 4) {
        if (
          Math.abs(first[i] - second[i]) +
            Math.abs(first[i + 1] - second[i + 1]) +
            Math.abs(first[i + 2] - second[i + 2]) >
          12
        ) {
          diff += 1;
        }
      }
      const target = (window as unknown as { __waeAnim: { ready: boolean; diffRatio: number } }).__waeAnim;
      target.diffRatio = Number((diff / (first.length / 4)).toFixed(4));
      target.ready = true;
    }, 260);
  } catch {
    /* 采样失败不影响预览 */
  }
});

const still = document.createElement('img');
still.style.cssText = 'width:320px;height:auto;display:block;margin:0 auto;border:1px solid #e2e8f5;';

shell.append(note, animated, still);
document.body.appendChild(shell);
document.body.style.margin = '0';

void rasterizePoster(SAMPLE).then(({ canvas, layout }) => {
  still.src = canvas.toDataURL('image/png');
  // 供 canvas-stats 读取像素（不参与布局）。
  (window as unknown as { __waeCanvas: HTMLCanvasElement }).__waeCanvas = canvas;
  note.textContent = `动态 SVG + 静态 PNG · 逻辑 ${layout.width}×${layout.height} · 动画 1.4s 入场`;
  (window as unknown as { __waeShare: { width: number; height: number; svgLength: number } }).__waeShare = {
    width: canvas.width,
    height: canvas.height,
    svgLength: svg.length,
  };
});