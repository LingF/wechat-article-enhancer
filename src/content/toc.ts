/**
 * 章节提取。原则：
 * 1. 只读 DOM，不给官方节点写入 id 或属性（回滚 = 移除我们自己的 shadow 容器）。
 * 2. 返回元素引用用于滚动高亮，不依赖页面锚点。
 * 3. 识别依据是「视觉信号」而不是标签：公众号作者大量使用 <p>/<section> + 内联样式做标题。
 * 4. 噪声（关注引导、来源、编辑署名）直接丢弃。
 */

import { MIN_TOC_ITEMS } from '../shared/constants';

export interface TocEntry {
  level: number;
  text: string;
  element: HTMLElement;
}

export interface HeadingCandidate {
  level: number;
  text: string;
}

/* ------------------------------- 文本规则 ------------------------------- */

const MAX_HEADING_CHARS = 40;
const MIN_HEADING_CHARS = 2;

/** 明显不是章节的噪声：引导关注、广告、署名。 */
const NOISE_PATTERN = /^(点击|关注|长按|扫码|识别|广告|转载|声明|责任编辑|本文来自|来源[:：]|编辑[:：]|作者[:：])/;
/** 公众号常见的「关注我们 / 观看视频号」尾巴，即使有背景色也要丢弃。 */
const PROMO_PATTERN = /(关注|订阅)[\s\S]{0,6}(视频号|公众号|蓝字|我们)|^大家都关注$/;
/**
 * 装饰性章节符号：公众号常用竖条/方块/圆点前缀做小标题（如「▐ 从可观察错误开始」）。
 * 只认几何符号与星标；刻意不含 `•` `·` `-` `*` `>` —— 它们更可能是正文的列表符号。
 */
const SECTION_MARKER = /^[\s\u2500-\u259f\u25a0-\u25ff\u2756\u203b\u2605\u2606]+/;

/** 文末互动引导（点亮在看、点赞、星标等），常被作者加粗。 */
const INTERACTION_PATTERN = /点亮|在看|点赞|星标|设为星标|你最好看|转发到朋友圈/;
/** 视频/音频/小程序等组件里的控件文案，不是章节。 */
const MEDIA_UI_PATTERN =
  /观看更多|退出全屏|切换到|进度条|全屏播放|分享视频|已关注|重播|视频加载失败|视频详情|播放|时长|倍速|全屏|静音|音量|清晰度/;

/** 这些子树整块跳过：视频播放器、音频、投票、小程序卡片等。 */
const IGNORE_SUBTREE =
  'mp-video-player, mpvideo, mpvoice, iframe, [data-pluginname], .appmsg_video, .video_tail_module, .js_video_card, .wx_video_error_box, table, figure';

export function cleanHeadingText(raw: string): string {
  return raw
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    // 剥掉装饰符号（▐ ▌ ■ ● 等）与行首标点，目录里只留文字。
    .replace(/^[\s\u2500-\u259f\u25a0-\u25ff·•\-—*>*#，,。.、；;：:！!？?"'“”‘’]+/, '')
    .replace(SECTION_MARKER, '')
    .trim();
}

export function isUsableHeading(text: string): boolean {
  if (text.length < MIN_HEADING_CHARS || text.length > MAX_HEADING_CHARS) return false;
  if (
    NOISE_PATTERN.test(text) ||
    PROMO_PATTERN.test(text) ||
    INTERACTION_PATTERN.test(text) ||
    MEDIA_UI_PATTERN.test(text)
  ) {
    return false;
  }
  // 以句末陈述/感叹标点结尾的多半是正文句；问号结尾是常见标题形式，保留。
  if (/[。！；!;]$/.test(text)) return false;
  // 纯数字或纯标点
  if (!/[\u4e00-\u9fa5A-Za-z]/.test(text)) return false;
  return true;
}

export function dedupeHeadings(candidates: HeadingCandidate[]): HeadingCandidate[] {
  const result: HeadingCandidate[] = [];
  let previous = '';
  for (const candidate of candidates) {
    if (candidate.text === previous) continue;
    result.push(candidate);
    previous = candidate.text;
  }
  return result;
}

/**
 * 仅用于「候选标题」的粗判：去重口径按采集顺序（先 h 标签、后整段加粗），
 * 与 extractToc 的 DOM 顺序去重可能差一条。正式挂载判定以 extractToc 结果为准。
 */
export function shouldShowToc(candidates: HeadingCandidate[], minItems: number = MIN_TOC_ITEMS): boolean {
  return dedupeHeadings(candidates).length >= minItems;
}

/* ------------------------------- 视觉规则 ------------------------------- */

/** 绝对兜底：字号 >= 该值一律视为标题（正文通常 15-18px）。 */
const LARGE_FONT_PX = 20;
/** 相对正文基准：大 2px 及以上视为标题（案例 4：正文 15px，大章节 17px）。 */
const RELATIVE_STEP_PX = 2;
/** 相对上限：比正文大超过该值多半是封面/引语，不当章节。 */
const RELATIVE_MAX_PX = 14;
/** 无背景色时，「整段加粗 + 短文本」才认作小标题。 */
const BOLD_SHORT_MAX_CHARS = 20;

export interface VisualSignature {
  /** 取子树中最大字号；读不到为 0。 */
  fontSize: number;
  /** 取最内层文本元素的文字颜色（如 "rgb(255, 255, 255)"）。 */
  color: string;
  /** 取最内层文本元素的背景色。 */
  backgroundColor: string;
  /** 整块文字都被 <strong>/<b> 包裹。 */
  strongFills: boolean;
  /** 自身或后代带 data-role="title"（135 编辑器等排版工具）。 */
  hasTitleRole: boolean;
  /** 文本被 <a> 包裹（相关推荐 / 历史文章链接），不能当章节。 */
  hasLink: boolean;
  /** 原文以装饰符号开头（▐ ▌ ■ ● 等），公众号常见的竖条小标题。 */
  hasSectionMarker: boolean;
}

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseColor(input: string): Rgba | null {
  if (!input) return null;
  const value = input.trim().toLowerCase();
  if (value === 'transparent' || value === 'none' || value === 'initial' || value === 'inherit') return null;

  const rgbMatch = /^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*(?:[,/]\s*([\d.]+)\s*)?\)$/.exec(value);
  if (rgbMatch) {
    return {
      r: Number(rgbMatch[1]),
      g: Number(rgbMatch[2]),
      b: Number(rgbMatch[3]),
      a: rgbMatch[4] === undefined ? 1 : Number(rgbMatch[4]),
    };
  }

  const hexMatch = /^#([0-9a-f]{3,8})$/.exec(value);
  if (hexMatch) {
    const hex = hexMatch[1];
    const expand = (part: string) => Number.parseInt(part.length === 1 ? part + part : part, 16);
    if (hex.length === 3 || hex.length === 4) {
      return {
        r: expand(hex[0]),
        g: expand(hex[1]),
        b: expand(hex[2]),
        a: hex.length === 4 ? expand(hex[3]) / 255 : 1,
      };
    }
    if (hex.length === 6 || hex.length === 8) {
      return {
        r: expand(hex.slice(0, 2)),
        g: expand(hex.slice(2, 4)),
        b: expand(hex.slice(4, 6)),
        a: hex.length === 8 ? expand(hex.slice(6, 8)) / 255 : 1,
      };
    }
  }
  return null;
}

function isTransparentColor(value: string): boolean {
  const parsed = parseColor(value);
  return !parsed || parsed.a < 0.2;
}

function relativeLuminance(color: Rgba): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
}

/** 背景是否「显著」：不是透明、也不是接近纯白（模板常见白底）。 */
export function isSignificantBackground(background: string): boolean {
  const color = parseColor(background);
  if (!color || color.a < 0.2) return false;
  return relativeLuminance(color) <= 0.9;
}

/** 微信正文里的链接蓝（rgb(0,82,255) 一类），整段加粗的推荐链接不能被当成标题。 */
export function isLinkBlue(color: string): boolean {
  const parsed = parseColor(color);
  if (!parsed) return false;
  return parsed.b >= 200 && parsed.b - parsed.r >= 60 && parsed.b - parsed.g >= 60;
}

/** 文字与背景对比是否足够强（判断反色块标题）。 */
export function hasStrongContrast(foreground: string, background: string): boolean {
  const fg = parseColor(foreground);
  const bg = parseColor(background);
  if (!fg || !bg) return false;
  return Math.abs(relativeLuminance(fg) - relativeLuminance(bg)) >= 0.25;
}

export interface ClassifyInput {
  tag: string;
  text: string;
  visual: VisualSignature;
  /** 正文基准字号（由 estimateBaseFontSize 估算）；0 或缺失表示不启用相对字号规则。 */
  baseFontSize?: number;
}

/** 判定一个块是否为章节标题，返回层级或 null。 */
export function classifyHeading(input: ClassifyInput): number | null {
  const { tag, text, visual } = input;
  const base = input.baseFontSize ?? 0;
  if (!isUsableHeading(text)) return null;
  // 链接块（相关推荐、往期文章）即使加粗也不是本章节。
  if (visual.hasLink) return null;

  const headingMatch = /^h([1-6])$/.exec(tag);
  if (headingMatch) return Number(headingMatch[1]);

  // 排版工具显式标注的标题（案例 3）。
  if (visual.hasTitleRole) return 2;

  // 装饰符号前缀优先于字号：「▐ 小节」是子章节，即使它的字号被放大也不能升成大章节。
  if (visual.hasSectionMarker) return 3;

  // 相对正文明显放大的字号（案例 4：正文 15px、大章节 17px）。
  if (
    base > 0 &&
    visual.fontSize >= base + RELATIVE_STEP_PX &&
    visual.fontSize <= base + RELATIVE_MAX_PX
  ) {
    return 2;
  }

  // 绝对字号兜底（案例 1：24px 黑底白字）。
  if (visual.fontSize >= LARGE_FONT_PX) return 2;

  // 反色块：有显著背景且文字与背景对比强（案例 2：深蓝底白字）。
  if (
    isSignificantBackground(visual.backgroundColor) &&
    hasStrongContrast(visual.color, visual.backgroundColor)
  ) {
    return 3;
  }

  // 整段加粗 + 短文本，作为无样式的兜底（长加粗段落视为强调，不算标题）。
  if (visual.strongFills && text.length <= BOLD_SHORT_MAX_CHARS && !isLinkBlue(visual.color)) return 3;

  return null;
}

/* ------------------------------- 抽取实现 ------------------------------- */

const BLOCK_SELECTOR = 'p,section,div,h1,h2,h3,h4,h5,h6,li,blockquote,td,th';

function depthOf(element: Element, root: Element): number {
  let depth = 0;
  let node: Element | null = element;
  while (node && node !== root) {
    depth += 1;
    node = node.parentElement;
  }
  return depth;
}

function styleOf(element: Element): CSSStyleDeclaration | null {
  const inline = (element as HTMLElement).style;
  if (inline && inline.length > 0) return inline;
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    try {
      return window.getComputedStyle(element);
    } catch {
      return null;
    }
  }
  return null;
}

/** 只读内联样式里第一个有效字号，避免为了估算基准反复递归子树。 */
function quickFontSize(element: HTMLElement): number {
  const own = Number.parseFloat(element.style?.fontSize ?? '');
  if (Number.isFinite(own) && own > 0) return own;
  for (const node of Array.from(element.querySelectorAll<HTMLElement>('[style]'))) {
    const size = Number.parseFloat(node.style.fontSize);
    if (Number.isFinite(size) && size > 0) return size;
  }
  return 0;
}

/**
 * 估算正文基准字号：按「字符数」加权取众数，只统计叶子文本块（避免父级重复计数）。
 * 样本不足（< 200 字）返回 0，表示不启用相对字号规则。
 */
export function estimateBaseFontSize(root: HTMLElement): number {
  const weight = new Map<number, number>();
  for (const element of Array.from(root.querySelectorAll<HTMLElement>('p,section,div,li,td,blockquote'))) {
    if (element.querySelector('p,section,div,li,td,blockquote')) continue;
    const text = (element.textContent ?? '').trim();
    if (text.length < 12) continue;
    const size = quickFontSize(element);
    if (size <= 0) continue;
    weight.set(size, (weight.get(size) ?? 0) + text.length);
  }
  let best = 0;
  let bestChars = 0;
  for (const [size, chars] of weight) {
    if (chars > bestChars) {
      best = size;
      bestChars = chars;
    }
  }
  return bestChars >= 200 ? best : 0;
}

/** 读取一个块的视觉签名（导出以便测试与调试）。 */
export function readVisual(block: HTMLElement): VisualSignature {
  let fontSize = 0;
  let color = '';
  let backgroundColor = '';
  let colorDepth = -1;
  let backgroundDepth = -1;

  const visit = (element: Element, depth: number) => {
    const style = styleOf(element);
    if (style) {
      const size = Number.parseFloat(style.getPropertyValue('font-size'));
      if (Number.isFinite(size) && size > fontSize) fontSize = size;

      const ownColor = style.getPropertyValue('color').trim();
      // 透明色不能覆盖祖先的有效颜色（getComputedStyle 对无背景后代返回 rgba(0,0,0,0)）。
      if (ownColor && depth >= colorDepth && !isTransparentColor(ownColor)) {
        color = ownColor;
        colorDepth = depth;
      }

      const ownBackground = (style.getPropertyValue('background-color') || style.getPropertyValue('background')).trim();
      if (ownBackground && depth >= backgroundDepth && !isTransparentColor(ownBackground)) {
        backgroundColor = ownBackground;
        backgroundDepth = depth;
      }
    }
    for (const child of Array.from(element.children)) visit(child, depth + 1);
  };
  visit(block, 0);

  const text = cleanHeadingText(block.textContent ?? '');
  const strong = block.querySelector('strong, b');
  const strongFills = Boolean(strong) && cleanHeadingText(strong?.textContent ?? '') === text;

  // data-role="title" 常标在外层模板容器上，内层文本块要能继承这个语义。
  const titleRoleNode =
    block.closest('[data-role="title"]') ??
    (block.matches('[data-role="title"]') ? block : block.querySelector('[data-role="title"]'));
  const hasTitleRole = Boolean(titleRoleNode);
  // 只有「整块文本都被同一个 <a> 包住」才算链接块；图片外层链接不应影响文字标题。
  let hasLink = false;
  for (const anchor of Array.from(block.querySelectorAll('a[href]'))) {
    if (cleanHeadingText(anchor.textContent ?? '') === text) {
      hasLink = true;
      break;
    }
  }
  if (!hasLink && block.matches('a[href]')) hasLink = true;

  // 装饰符号前缀（▐ ▌ ■ ● 等）：公众号常见的竖条小标题，与字号无关。
  const hasSectionMarker = SECTION_MARKER.test((block.textContent ?? '').replace(/^\s+/, ''));

  return { fontSize, color, backgroundColor, strongFills, hasTitleRole, hasLink, hasSectionMarker };
}

/**
 * 从正文容器提取章节；返回空数组表示不值得导航。
 * 嵌套模板（案例 3 有五层 section）会产生大量同文本候选，这里「最内层优先 + 文本去重」。
 */
export function extractToc(root: HTMLElement): TocEntry[] {
  const collected: Array<{ element: HTMLElement; level: number; text: string; depth: number }> = [];
  const baseFontSize = estimateBaseFontSize(root);

  for (const element of Array.from(root.querySelectorAll<HTMLElement>(BLOCK_SELECTOR))) {
    // 视频播放器 / 音频 / 小程序卡片里的控件文本一律不算章节。
    if (element.closest(IGNORE_SUBTREE)) continue;
    const text = cleanHeadingText(element.textContent ?? '');
    if (!isUsableHeading(text)) continue;
    const level = classifyHeading({
      tag: element.tagName.toLowerCase(),
      text,
      visual: readVisual(element),
      baseFontSize,
    });
    if (level === null) continue;
    collected.push({ element, level, text, depth: depthOf(element, root) });
  }

  // 最内层优先：外层包裹节点（模板的 section 套 section）先不谈，内层先占位。
  collected.sort((a, b) => b.depth - a.depth);

  const chosen: typeof collected = [];
  for (const candidate of collected) {
    if (chosen.some((item) => item.text === candidate.text)) continue;
    if (chosen.some((item) => item.element.contains(candidate.element) || candidate.element.contains(item.element))) {
      continue;
    }
    chosen.push(candidate);
  }

  // 4 = Node.DOCUMENT_POSITION_FOLLOWING；不引用全局 Node，便于非浏览器环境复用。
  chosen.sort((a, b) => {
    if (a.element === b.element) return 0;
    return a.element.compareDocumentPosition(b.element) & 4 ? -1 : 1;
  });

  return chosen.map(({ element, level, text }) => ({ level, text, element }));
}
