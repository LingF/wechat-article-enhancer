import { describe, expect, it, vi } from 'vitest';

import { buildQrMatrix } from '@/share/qrcode';
import {
  buildPosterSvg,
  escapeXml,
  posterSvgDataUrl,
  qrPath,
  type PosterSvgInput,
} from '@/share/poster-svg';

const AT = new Date(2026, 11, 11, 9, 30).getTime();
const URL_SAMPLE = 'https://mp.weixin.qq.com/s/test';

/**
 * 只做一次性入场动效，没有循环动画。
 * 原因（产品决策）：循环动效会让「图片态里看到的画面」与「复制/下载出去的静态 PNG」永久不一致
 * ——实测像素差异 6.65%；去掉后入场播完即完全一致（行投影相关系数 0.991）。所见即所得优先。
 */
const KEYFRAMES = ['wae-rise', 'wae-fade', 'wae-grow', 'wae-pop'];
/** 入场动画的元素类：源码里 6 个类都声明了 animation（.wae-note / .wae-foot 共用 wae-fade）。 */
const ANIMATED_CLASSES = ['wae-line', 'wae-label', 'wae-rule', 'wae-qr', 'wae-note', 'wae-foot'];

function input(overrides: Partial<PosterSvgInput> = {}): PosterSvgInput {
  return {
    title: '文章标题',
    summary: '一句核心观点。',
    author: '增长实验室',
    at: AT,
    url: URL_SAMPLE,
    ...overrides,
  };
}

function staticSvg(overrides: Partial<PosterSvgInput> = {}): string {
  return buildPosterSvg(input({ animate: false, ...overrides })).svg;
}

function animatedSvg(overrides: Partial<PosterSvgInput> = {}): string {
  return buildPosterSvg(input({ animate: true, ...overrides })).svg;
}

/** 取二维码 path 的 d（二维码被合并成唯一一条 path）。 */
function qrPathData(svg: string): string {
  const match = /<path\b[^>]*\bd="([^"]*)"/.exec(svg);
  if (!match) throw new Error('SVG 中没有 path');
  return match[1];
}

describe('buildPosterSvg：动效开关（只做一次性入场，循环动效会破坏与导出 PNG 的一致性）', () => {
  // 每个 keyframes 单独一条用例：缺哪一个一眼可见，而不是整组断言一起红。
  it.each(KEYFRAMES)('animate=true 声明 @keyframes %s', (name) => {
    expect(animatedSvg()).toContain(`@keyframes ${name}`);
  });

  it('keyframes 恰好这 4 组，且没有任何循环动画', () => {
    const svg = animatedSvg();
    const names = Array.from(svg.matchAll(/@keyframes\s+([\w-]+)/g), (match) => match[1]);

    expect(names).toEqual(KEYFRAMES);
    // 防回退：再有人加回 wae-drift / wae-sheen 这类 infinite 动画会在这里红。
    expect(svg).not.toContain('infinite');
    expect(svg).not.toContain('wae-drift');
    expect(svg).not.toContain('wae-sheen');
  });

  it('animate=true 带 style、reduced-motion 兜底、6 个入场类各自的 animation 声明与延迟', () => {
    const svg = animatedSvg();

    expect(svg).toContain('<style>');
    expect(svg).toContain('prefers-reduced-motion: reduce');

    for (const className of ANIMATED_CLASSES) {
      // 元素上挂类
      expect(svg).toContain(`class="${className}"`);
      // 样式表里该选择器组确实声明了 animation（不是只挂了个空类）
      expect(svg).toMatch(new RegExp(`\\.${className}[^{]*\\{[^}]*animation:`));
    }
    // 每个入场元素各自带延迟，才有「逐条升起」的观感。
    const delays = svg.match(/animation-delay:/g) ?? [];
    expect(delays.length).toBeGreaterThanOrEqual(ANIMATED_CLASSES.length);
  });

  it('animate=false 完全不含动效：无 keyframes、无 reduced-motion、无动画类与延迟', () => {
    const svg = staticSvg();

    expect(svg).not.toContain('@keyframes');
    expect(svg).not.toContain('prefers-reduced-motion');
    expect(svg).not.toContain('animation');
    expect(svg).not.toContain('<style>');
    expect(svg).not.toMatch(/class="wae-/);
  });

  it('两种模式都是可解析的 SVG，根元素带命名空间', () => {
    for (const svg of [staticSvg(), animatedSvg()]) {
      const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
      expect(parsed.querySelector('parsererror')).toBeNull();
      expect(parsed.documentElement.tagName).toBe('svg');
      expect(parsed.documentElement.namespaceURI).toBe('http://www.w3.org/2000/svg');
    }
  });
});

describe('buildPosterSvg：画布与无障碍', () => {
  it.each([
    ['静态', false],
    ['动效', true],
  ])('%s模式：role="img"、aria-label、默认 viewBox 1080×1440', (_label, animate) => {
    const { svg, layout } = buildPosterSvg(input({ animate }));

    expect(svg).toContain('role="img"');
    expect(svg).toMatch(/aria-label="[^"]+"/);
    expect(svg).toContain('viewBox="0 0 1080 1440"');
    expect(svg).toContain('width="1080"');
    expect(svg).toContain('height="1440"');
    expect(layout.width).toBe(1080);
    expect(layout.height).toBe(1440);
  });

  it('自定义宽高同步进 viewBox 与 width/height', () => {
    const { svg, layout } = buildPosterSvg(input({ width: 600, height: 1200 }));

    expect(svg).toContain('viewBox="0 0 600 1200"');
    expect(svg).toContain('width="600"');
    expect(svg).toContain('height="1200"');
    expect(layout.width).toBe(600);
    expect(layout.height).toBe(1200);
    // 坐标不能出现 NaN/Infinity，否则浏览器整张图作废。
    expect(svg).not.toMatch(/NaN|Infinity/);
  });

  it('空标题与空摘要仍输出完整画布', () => {
    const { svg } = buildPosterSvg(input({ title: '', summary: '', animate: false }));

    expect(svg).toContain('viewBox="0 0 1080 1440"');
    expect(svg).not.toMatch(/NaN|Infinity/);
    expect(svg).toContain('来自「增长实验室」');
  });
});

describe('buildPosterSvg：文本转义', () => {
  it('标题里的 XML 元字符全部转义，输出中无裸标签', () => {
    const svg = buildPosterSvg(
      input({ title: '<b>&"\'', summary: '摘要', animate: false }),
    ).svg;

    expect(svg).not.toContain('<b>');
    expect(svg).toContain('&lt;b&gt;&amp;&quot;&apos;');
  });

  it('摘要里的尖括号/& 被转义，不会注入脚本', () => {
    const svg = buildPosterSvg(
      input({ title: '标题', summary: '<script>a&b()</script>', animate: false }),
    ).svg;

    expect(svg).not.toContain('<script');
    expect(svg).toContain('&lt;script&gt;a&amp;b()&lt;/script&gt;');
  });

  it('正常中文原样出现（不被转义成实体）', () => {
    const svg = buildPosterSvg(
      input({ title: '中文标题', summary: '中文摘要内容。', animate: false }),
    ).svg;

    expect(svg).toContain('中文标题');
    expect(svg).toContain('中文摘要内容。');
    expect(svg).toContain('文章核心观点');
    expect(svg).toContain('扫码阅读');
  });
});

describe('buildPosterSvg：二维码', () => {
  it('二维码合并为单条 path，path 数与暗模块数精确匹配', () => {
    const svg = staticSvg();
    const pathTags = svg.match(/<path/g) ?? [];

    expect(pathTags.length).toBeLessThanOrEqual(3);
    expect(pathTags.length).toBe(1);

    const matrix = buildQrMatrix(URL_SAMPLE);
    let dark = 0;
    for (let row = 0; row < matrix.size; row += 1) {
      for (let col = 0; col < matrix.size; col += 1) {
        if (matrix.isDark(row, col)) dark += 1;
      }
    }
    expect(dark).toBeGreaterThan(0);

    const segments = qrPathData(svg).match(/M/g) ?? [];
    expect(segments.length).toBe(dark);
  });

  it('动效开关只改 class/延迟，不改二维码几何', () => {
    expect(qrPathData(animatedSvg())).toBe(qrPathData(staticSvg()));
  });

  it('二维码内容过长时降级为留白卡片，海报其余部分仍完整', () => {
    const svg = buildPosterSvg(
      input({ url: `https://mp.weixin.qq.com/s/${'x'.repeat(20000)}`, animate: false }),
    ).svg;

    expect(svg).not.toContain('<path');
    expect(svg).toContain('role="img"');
    expect(svg).toContain('viewBox="0 0 1080 1440"');
    expect(svg).toContain('来自「增长实验室」');
  });
});

describe('buildPosterSvg：页脚', () => {
  it('含「来自「作者」 · YYYY-MM-DD」，日期取 at 的本地日期', () => {
    const { svg, layout } = buildPosterSvg(input({ animate: false }));

    expect(layout.footerText).toBe('来自「增长实验室」 · 2026-12-11');
    expect(svg).toContain('来自「增长实验室」 · 2026-12-11');
  });

  it('无作者时回落为公众号文章，日期仍按 at 格式化', () => {
    const svg = staticSvg({ author: undefined, at: new Date(2026, 0, 5, 23, 0).getTime() });

    expect(svg).toContain('来自公众号文章 · 2026-01-05');
  });

  it('animate 与 at 无关：同一 at 下两种模式页脚一致', () => {
    const still = buildPosterSvg(input({ animate: false }));
    const animated = buildPosterSvg(input({ animate: true }));

    expect(animated.layout.footerText).toBe(still.layout.footerText);
    expect(animated.layout.footerY).toBe(still.layout.footerY);
  });

  it('不传 at 时用当天日期，格式仍是 YYYY-MM-DD', () => {
    vi.useFakeTimers();
    // 卡在 23:59:59：真实时钟跨天会让断言随机失败。
    vi.setSystemTime(new Date(2026, 6, 1, 23, 59, 59));
    try {
      const { layout } = buildPosterSvg({ title: '标题', summary: '摘要', url: URL_SAMPLE });

      expect(layout.footerText).toBe('来自公众号文章 · 2026-07-01');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('qrPath', () => {
  /** 2×2 假矩阵：默认对角两个暗模块。 */
  const diagonal = {
    size: 2,
    isDark: (row: number, col: number) => row === col,
  };

  function firstModule(d: string): { x: number; y: number } {
    const match = /^M(-?[\d.]+) (-?[\d.]+)/.exec(d);
    if (!match) throw new Error(`path 不以 M 开头：${d}`);
    return { x: Number(match[1]), y: Number(match[2]) };
  }

  it('2×2 矩阵暗模块 2 个 → d 恰好含 2 个 M，且每段是闭合矩形', () => {
    const d = qrPath(diagonal, 10, 10, 120, 0);

    expect(d.match(/M/g) ?? []).toHaveLength(2);
    expect(d).toBe('M10 10h60v60h-60zM70 70h60v60h-60z');
  });

  it('quiet 参与总格数计算：quiet=2 时首个 M 的 x/y 为 x + 2*cell', () => {
    const d = qrPath(diagonal, 10, 10, 120, 2);
    const cell = 120 / (2 + 2 * 2);

    expect(firstModule(d)).toEqual({ x: 10 + 2 * cell, y: 10 + 2 * cell });
    expect(d).toBe('M50 50h20v20h-20zM70 70h20v20h-20z');
    // quiet 默认值就是 2，与显式传 2 等价。
    expect(qrPath(diagonal, 10, 10, 120)).toBe(d);
  });

  it.each([
    [0, 10, 60],
    [1, 40, 30],
    [2, 50, 20],
  ])('quiet=%i：起始坐标 %i、模块边长 %i', (quiet, startX, cell) => {
    const d = qrPath(diagonal, 10, 10, 120, quiet);

    expect(firstModule(d).x).toBe(startX);
    expect(d).toContain(`h${cell}v${cell}h-${cell}z`);
  });

  it('全暗矩阵每个模块一段，数量为 size²', () => {
    const allDark = { size: 3, isDark: () => true };
    const d = qrPath(allDark, 0, 0, 90, 0);

    expect(d.match(/M/g) ?? []).toHaveLength(9);
    expect(d).toContain('M0 0h30v30h-30z');
    expect(d).toContain('M60 60h30v30h-30z');
  });

  it('没有暗模块时返回空串', () => {
    expect(qrPath({ size: 3, isDark: () => false }, 0, 0, 90, 2)).toBe('');
  });

  it('边长不能整除时坐标保留两位小数，不产生浮点长尾', () => {
    const d = qrPath({ size: 3, isDark: () => true }, 0, 0, 100, 0);

    expect(d).not.toMatch(/\d\.\d{3,}/);
    for (const segment of d.match(/M[^M]+/g) ?? []) {
      expect(segment).toMatch(/^M\d+(\.\d{1,2})? \d+(\.\d{1,2})?h\d+(\.\d{1,2})?v\d+(\.\d{1,2})?h-\d+(\.\d{1,2})?z$/);
    }
  });
});

describe('escapeXml', () => {
  it('& < > " \' 五个字符全覆盖且顺序正确（& 先转义，不二次转义）', () => {
    expect(escapeXml('&<>"\'')).toBe('&amp;&lt;&gt;&quot;&apos;');
    expect(escapeXml('&')).toBe('&amp;');
    expect(escapeXml('<')).toBe('&lt;');
    expect(escapeXml('>')).toBe('&gt;');
    expect(escapeXml('"')).toBe('&quot;');
    expect(escapeXml("'")).toBe('&apos;');
  });

  it('普通文本与中文原样返回，空串不抛错', () => {
    expect(escapeXml('中文标题 123')).toBe('中文标题 123');
    expect(escapeXml('')).toBe('');
  });
});

describe('posterSvgDataUrl', () => {
  it('返回 data:image/svg+xml;charset=utf-8, 前缀且内容已 encodeURIComponent', () => {
    const svg = '<svg>中文 空 格</svg>';
    const url = posterSvgDataUrl(svg);
    const prefix = 'data:image/svg+xml;charset=utf-8,';

    expect(url.startsWith(prefix)).toBe(true);
    expect(url.slice(prefix.length)).toBe(encodeURIComponent(svg));
    expect(url).toContain('%3Csvg%3E');
    expect(url).toContain('%20');
    expect(url).toContain(encodeURIComponent('中文'));
    expect(url).not.toContain('<');
    expect(decodeURIComponent(url.slice(prefix.length))).toBe(svg);
  });

  it('真实海报 SVG 编码后可无损还原（<img> 与光栅化都依赖它）', () => {
    const { svg } = buildPosterSvg(input({ animate: false }));
    const url = posterSvgDataUrl(svg);
    const prefix = 'data:image/svg+xml;charset=utf-8,';

    expect(url.startsWith(prefix)).toBe(true);
    expect(decodeURIComponent(url.slice(prefix.length))).toBe(svg);
  });
});