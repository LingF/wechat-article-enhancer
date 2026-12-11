/**
 * 海报 SVG（借鉴 Qwen-SVG 的「纯代码表示」思路）：
 * - 以 <path>/<rect>/<circle> 绘形，<linearGradient>/<radialGradient> 赋色；
 * - 只做一次性入场动效（不循环：循环会破坏「看到的画面」与「导出的 PNG」一致性）；
 * - 文字用 <text> 承载，二维码合并为单条 <path>（体积小、渲染快）。
 *
 * 同一份 SVG 有两个用途：
 *   animate=true  → 注入侧边栏图片态播放（内联，离开即销毁）
 *   animate=false → 作为静态源光栅化成 PNG（复制/下载/放大），与动效首帧一致
 */

import { computeShareLayout, formatDate, wrapText } from './layout';
import type { ShareLayout } from './layout';
import { buildQrMatrix } from './qrcode';

export interface PosterSvgInput {
  title: string;
  summary: string;
  author?: string;
  at?: number;
  url: string;
  width?: number;
  height?: number;
  /** 是否输出动效（静态导出一律 false）。 */
  animate?: boolean;
}

export interface PosterSvgResult {
  svg: string;
  layout: ShareLayout;
}

const COLOR = {
  page: '#FBF8F3',
  pageAlt: '#F6F1E7',
  topBar: '#B08968',
  label: '#B08968',
  title: '#1D2129',
  summary: '#3A3F47',
  rule: '#B08968',
  qrCard: '#FFFFFF',
  qrBorder: '#E9E3D9',
  qrNote: '#6E737B',
  footer: '#8C9097',
  qrDark: '#1D2129',
  glow: '#E8C89A',
};

const SANS =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
const SERIF = '"Songti SC", "Noto Serif SC", "Source Han Serif SC", "PingFang SC", serif';

/** XML 文本转义（标题/摘要来自外部内容，必须转义）。 */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const round = (value: number, digits = 2): number => Number(value.toFixed(digits));

/** 把二维码矩阵合并成一条 path（每个暗模块一个矩形段）。 */
export function qrPath(
  matrix: { size: number; isDark: (row: number, col: number) => boolean },
  x: number,
  y: number,
  size: number,
  quiet = 2,
): string {
  const total = matrix.size + quiet * 2;
  const cell = size / total;
  const segments: string[] = [];
  for (let row = 0; row < matrix.size; row += 1) {
    for (let col = 0; col < matrix.size; col += 1) {
      if (!matrix.isDark(row, col)) continue;
      const px = round(x + (col + quiet) * cell);
      const py = round(y + (row + quiet) * cell);
      const w = round(cell);
      segments.push(`M${px} ${py}h${w}v${w}h-${w}z`);
    }
  }
  return segments.join('');
}

const ANIMATION_CSS = `
@keyframes wae-rise { from { opacity: 0; transform: translateY(16px); } to { opacity: 1; transform: translateY(0); } }
@keyframes wae-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes wae-grow { from { transform: scaleX(0); } to { transform: scaleX(1); } }
@keyframes wae-pop { from { opacity: 0; transform: scale(.94); } to { opacity: 1; transform: scale(1); } }
.wae-line, .wae-rule, .wae-qr, .wae-note, .wae-foot, .wae-label {
  transform-box: fill-box;
  transform-origin: left center;
}
.wae-line { animation: wae-rise .62s cubic-bezier(.22,.61,.36,1) both; }
.wae-label { animation: wae-fade .5s ease both; }
.wae-rule { animation: wae-grow .55s cubic-bezier(.22,.61,.36,1) both; }
.wae-qr { animation: wae-pop .6s cubic-bezier(.22,.61,.36,1) both; transform-origin: center; }
.wae-note, .wae-foot { animation: wae-fade .6s ease both; }
/* 只做一次性入场动画：播完即与导出的静态 PNG 完全一致（所见即所得）。 */
@media (prefers-reduced-motion: reduce) {
  .wae-line, .wae-rule, .wae-qr, .wae-note, .wae-foot, .wae-label {
    animation: none !important;
    opacity: 1 !important;
    transform: none !important;
  }
}
`;

export function buildPosterSvg(input: PosterSvgInput): PosterSvgResult {
  const animate = input.animate ?? false;
  const layout = computeShareLayout({
    title: input.title,
    summary: input.summary,
    author: input.author,
    date: formatDate(input.at ?? Date.now()),
    width: input.width,
    height: input.height,
  });

  const { width, height, padding } = layout;
  const parts: string[] = [];

  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="文章核心观点分享图">`,
  );

  /* ---------------- defs：渐变 + 动效 ---------------- */
  parts.push('<defs>');
  parts.push(
    `<linearGradient id="wae-bg" x1="0" y1="0" x2="0.4" y2="1">
      <stop offset="0" stop-color="${COLOR.page}"/>
      <stop offset="1" stop-color="${COLOR.pageAlt}"/>
    </linearGradient>`,
  );
  parts.push(
    `<linearGradient id="wae-bar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="${COLOR.topBar}"/>
      <stop offset="0.55" stop-color="#C9A87C"/>
      <stop offset="1" stop-color="${COLOR.topBar}"/>
    </linearGradient>`,
  );
  parts.push(
    `<radialGradient id="wae-glow" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="${COLOR.glow}" stop-opacity="0.85"/>
      <stop offset="1" stop-color="${COLOR.glow}" stop-opacity="0"/>
    </radialGradient>`,
  );
  if (animate) parts.push(`<style>${ANIMATION_CSS}</style>`);
  parts.push('</defs>');

  /* ---------------- 背景 ---------------- */
  parts.push(`<rect width="${width}" height="${height}" fill="url(#wae-bg)"/>`);

  // 右下角柔光：静态装饰，落在正文之外的留白区，不干扰阅读
  const glowR = 260;
  parts.push(
    `<circle cx="${width - 120}" cy="${height - 260}" r="${glowR}" fill="url(#wae-glow)" opacity="0.4"/>`,
  );

  // 顶部色条
  parts.push(`<rect x="0" y="0" width="${width}" height="14" fill="url(#wae-bar)"/>`);

  /* ---------------- 标签 ---------------- */
  parts.push(
    `<text class="${animate ? 'wae-label' : ''}" x="${padding}" y="${round(layout.labelY)}" dominant-baseline="text-before-edge" fill="${COLOR.label}" font-family='${SANS}' font-size="${layout.labelFont}" font-weight="500" letter-spacing="3">${escapeXml(layout.labelText)}</text>`,
  );

  /* ---------------- 标题 ---------------- */
  layout.titleLines.forEach((line, index) => {
    const delay = animate ? ` style="animation-delay:${80 + index * 90}ms"` : '';
    parts.push(
      `<text class="${animate ? 'wae-line' : ''}"${delay} x="${padding}" y="${round(layout.titleY + index * layout.titleFont * 1.26)}" dominant-baseline="text-before-edge" fill="${COLOR.title}" font-family='${SERIF}' font-size="${layout.titleFont}" font-weight="600">${escapeXml(line)}</text>`,
    );
  });

  /* ---------------- 强调线 ---------------- */
  parts.push(
    `<rect class="${animate ? 'wae-rule' : ''}"${animate ? ' style="animation-delay:360ms"' : ''} x="${padding}" y="${round(layout.ruleY)}" width="${layout.ruleWidth}" height="${layout.ruleHeight}" rx="${layout.ruleHeight / 2}" fill="${COLOR.rule}"/>`,
  );

  /* ---------------- 摘要 ---------------- */
  layout.summaryLines.forEach((line, index) => {
    const delay = animate ? ` style="animation-delay:${420 + index * 36}ms"` : '';
    parts.push(
      `<text class="${animate ? 'wae-note' : ''}"${delay} x="${padding}" y="${round(layout.summaryY + index * layout.summaryFont * 1.9)}" dominant-baseline="text-before-edge" fill="${COLOR.summary}" font-family='${SANS}' font-size="${layout.summaryFont}" font-weight="400">${escapeXml(line)}</text>`,
    );
  });

  /* ---------------- 二维码卡片 ---------------- */
  const qrDelay = animate ? ` style="animation-delay:${560}ms"` : '';
  parts.push(
    `<rect class="${animate ? 'wae-qr' : ''}"${qrDelay} x="${round(layout.qrX)}" y="${round(layout.qrY)}" width="${layout.qrSize}" height="${layout.qrSize}" rx="18" fill="${COLOR.qrCard}" stroke="${COLOR.qrBorder}" stroke-width="1"/>`,
  );

  try {
    const matrix = buildQrMatrix(input.url);
    const inner = layout.qrSize - 28;
    parts.push(
      `<path class="${animate ? 'wae-qr' : ''}"${qrDelay} fill="${COLOR.qrDark}" d="${qrPath(matrix, layout.qrX + 14, layout.qrY + 14, inner)}"/>`,
    );
  } catch {
    // 二维码生成失败不阻断海报：留白卡片。
  }

  /* ---------------- 二维码旁说明（右对齐贴住二维码） ---------------- */
  layout.qrNoteLines.forEach((line, index) => {
    const delay = animate ? ` style="animation-delay:${640 + index * 60}ms"` : '';
    parts.push(
      `<text class="${animate ? 'wae-note' : ''}"${delay} x="${round(layout.qrNoteRight)}" y="${round(layout.qrNoteY + index * layout.qrNoteFont * 1.7)}" dominant-baseline="text-before-edge" text-anchor="end" fill="${COLOR.qrNote}" font-family='${SANS}' font-size="${layout.qrNoteFont}" font-weight="400">${escapeXml(line)}</text>`,
    );
  });

  /* ---------------- 页脚 ---------------- */
  parts.push(
    `<text class="${animate ? 'wae-foot' : ''}"${animate ? ' style="animation-delay:700ms"' : ''} x="${width / 2}" y="${round(layout.footerY)}" dominant-baseline="text-before-edge" text-anchor="middle" fill="${COLOR.footer}" font-family='${SANS}' font-size="${layout.footerFont}" font-weight="400">${escapeXml(layout.footerText)}</text>`,
  );

  parts.push('</svg>');
  return { svg: parts.join(''), layout };
}

/** 生成稳定尺寸的 SVG data URI（用于 <img> / 光栅化）。 */
export function posterSvgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** 折行工具复导出，便于测试与外部预览。 */
export { wrapText };