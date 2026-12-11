/** 正文纯文本抽取 + 8000 字截断（纯函数为主，便于单测）。 */

import { BODY_TEXT_LIMIT } from '../shared/constants';

/** 段落之间的分隔符：不放换行，避免模型把排版当内容。 */
const BLOCK_SEPARATOR = '\n';

/** 块级容器：文本属于同一个块时不插入分隔符。 */
const BLOCK_SELECTOR =
  'p,div,section,article,header,footer,li,h1,h2,h3,h4,h5,h6,blockquote,td,th,pre,figure,figcaption';

/**
 * 从正文容器抽取可读文本。
 * 跳过 script/style，以及明显是占位图的 img（保留文字说明不算内容）。
 */
export function extractPlainText(root: HTMLElement): string {
  const walker = root.ownerDocument.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          const element = node as Element;
          const tag = element.tagName.toLowerCase();
          if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'svg') {
            return NodeFilter.FILTER_REJECT;
          }
          if (element.matches('[hidden], [aria-hidden="true"]')) return NodeFilter.FILTER_REJECT;
          // <br> 是空元素，只能作为节点本身被访问，用作硬换行。
          return tag === 'br' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
        }
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        const tag = parent.tagName.toLowerCase();
        if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'svg') {
          return NodeFilter.FILTER_REJECT;
        }
        if (parent.closest('[hidden], [aria-hidden="true"]')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    },
  );

  const chunks: string[] = [];
  let current = '';
  let lastBlock: Element | null = null;

  const flush = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };

  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeType === Node.ELEMENT_NODE) {
      // 能进入这里且被 ACCEPT 的元素只有 <br>。
      flush();
      continue;
    }
    const parent = node.parentElement;
    if (!parent) continue;
    // 用最近的块级祖先判断段落边界，避免 <p><span>…</span></p> 这类内联包裹导致粘连。
    const block = parent.closest(BLOCK_SELECTOR);
    if (block !== lastBlock) {
      flush();
      lastBlock = block;
    }
    const data = node.nodeValue ?? '';
    const normalized = data.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ');
    if (!normalized.trim()) continue;
    current += normalized;
  }
  flush();

  return chunks
    .map((chunk) => chunk.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(BLOCK_SEPARATOR);
}

/** 按 Unicode 码点截断到 limit，保留开头。 */
export function truncateToLimit(text: string, limit: number = BODY_TEXT_LIMIT): { text: string; truncated: boolean } {
  const chars = Array.from(text);
  if (chars.length <= limit) return { text, truncated: false };
  return { text: chars.slice(0, limit).join(''), truncated: true };
}

export function textForPrompt(root: HTMLElement): { text: string; truncated: boolean } {
  return truncateToLimit(extractPlainText(root));
}