/** 创建 shadow host：与官方页样式彻底隔离，卸载时只需移除这一个节点。 */

import panelCss from './styles.css?inline';

export const ROOT_ATTR = 'data-wae-root';

export interface ShadowHost {
  host: HTMLDivElement;
  shadow: ShadowRoot;
}

export function findExistingHost(doc: Document): HTMLElement | null {
  const node = doc.querySelector(`[${ROOT_ATTR}]`);
  return node instanceof HTMLElement ? node : null;
}

export function createShadowHost(doc: Document = document): ShadowHost {
  const host = doc.createElement('div');
  host.setAttribute(ROOT_ATTR, '1');
  host.style.position = 'fixed';
  host.style.top = '96px';
  host.style.right = '24px';
  host.style.zIndex = '2147483000';
  host.style.width = '264px';

  const shadow = host.attachShadow({ mode: 'open' });
  const style = doc.createElement('style');
  style.textContent = panelCss;
  shadow.appendChild(style);

  return { host, shadow };
}