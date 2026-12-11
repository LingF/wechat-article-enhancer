/**
 * 微信公众号文章页的 DOM 选择器，全部集中于此。
 * 官方页改版时只改这一个文件；任何选择器都允许失败，调用方必须按「拿不到就降级」处理。
 */

export const SEL = {
  /** 正文容器 */
  content: '#js_content',
  /** 文章大标题 */
  title: '#activity-name',
  /** 公众号名 / 作者 */
  author: '#js_name',
  /** 正文内标题候选（相对正文容器） */
  headings: 'h1,h2,h3,h4,h5,h6',
  /** 加粗短段落常被公众号作者当作小标题 */
  strongHeadings: 'p > strong, p > b, section > strong, section > b',
} as const;

/** 在 document 中找正文容器；找不到返回 null。 */
export function findContentRoot(doc: Document): HTMLElement | null {
  const node = doc.querySelector(SEL.content);
  return node instanceof HTMLElement ? node : null;
}

/** 文章标题；取不到时回落 document.title（去掉「 - 微信公众平台」尾巴）。 */
export function findArticleTitle(doc: Document): string {
  const node = doc.querySelector(SEL.title);
  const text = node?.textContent?.replace(/\s+/g, ' ').trim();
  if (text) return text;
  return doc.title.replace(/\s*[-–|]\s*微信公众平台\s*$/, '').trim();
}

export function findAuthor(doc: Document): string {
  const node = doc.querySelector(SEL.author);
  return node?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

/**
 * 等待正文容器出现。公众号文章由脚本异步渲染，document_idle 时可能还没有 #js_content。
 * 超时返回 null（调用方静默退出）。
 */
export function waitForContent(doc: Document, timeoutMs: number): Promise<HTMLElement | null> {
  const immediate = findContentRoot(doc);
  if (immediate) return Promise.resolve(immediate);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: HTMLElement | null) => {
      if (settled) return;
      settled = true;
      observer.disconnect();
      clearTimeout(timer);
      resolve(value);
    };

    const observer = new MutationObserver(() => {
      const found = findContentRoot(doc);
      if (found) finish(found);
    });
    observer.observe(doc.documentElement, { childList: true, subtree: true });

    const timer = setTimeout(() => finish(findContentRoot(doc)), timeoutMs);
  });
}