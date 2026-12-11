/** 从正文里挑出「值得看」的插图，供侧边栏图集使用。 */

export interface ArticleImage {
  src: string;
  alt: string;
}

/** 头像/二维码/表情等装饰图。 */
const DECOR_CLASS = /(avatar|emoji|icon|qrcode|qr_code|profile|logo|badge|gif_bg)/i;
/** 明确的非内容图（data-type 标记）。 */
const DECOR_TYPE = /(avatar|qrcode)/i;

function readSize(img: HTMLImageElement, attr: 'width' | 'height'): number {
  const dataAttr = img.getAttribute(attr === 'width' ? 'data-w' : 'data-h');
  const fromData = Number(dataAttr);
  if (Number.isFinite(fromData) && fromData > 0) return fromData;
  const natural = attr === 'width' ? img.naturalWidth : img.naturalHeight;
  if (Number.isFinite(natural) && natural > 0) return natural;
  return 0;
}

/**
 * 提取正文插图：优先 data-src（懒加载），去重，过滤明显装饰图与小图。
 * 只读 DOM，不改动页面。
 */
export function extractArticleImages(root: HTMLElement): ArticleImage[] {
  const seen = new Set<string>();
  const images: ArticleImage[] = [];

  for (const img of Array.from(root.querySelectorAll<HTMLImageElement>('img'))) {
    const src = (img.getAttribute('data-src') || img.getAttribute('src') || '').trim();
    if (!src || !/^https?:\/\//i.test(src)) continue;
    if (DECOR_CLASS.test(img.className || '')) continue;
    if (DECOR_TYPE.test(img.getAttribute('data-type') || '')) continue;
    if (src.includes('wx_fmt=emoticon')) continue;

    const width = readSize(img, 'width');
    const height = readSize(img, 'height');
    // 已知尺寸时过滤小图标；未知尺寸（懒加载未触发）保留，避免误杀正文图。
    if (width > 0 && width < 180) continue;
    if (height > 0 && height < 120) continue;

    if (seen.has(src)) continue;
    seen.add(src);
    images.push({ src, alt: (img.getAttribute('alt') || '').trim() });
  }

  return images;
}