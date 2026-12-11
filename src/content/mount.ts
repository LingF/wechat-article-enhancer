/** 挂载侧边栏：单页单实例，失败静默（不干扰官方页面）。 */

import { readCollapsed, writeCollapsed } from './ui-prefs';
import { createPanel, type PanelHandle, type PanelOptions } from './sidebar/Panel';
import { createShadowHost, findExistingHost } from './sidebar/ShadowHost';

export interface MountInput extends Omit<PanelOptions, 'host' | 'shadow'> {
  doc: Document;
}

export async function mountArticlePanel(input: MountInput): Promise<PanelHandle | null> {
  const { doc, ...panelOptions } = input;
  if (findExistingHost(doc)) return null;
  if (!doc.body) return null;

  const { host, shadow } = createShadowHost(doc);
  const collapsed = await readCollapsed();
  const panel = createPanel({ ...panelOptions, host, shadow }, collapsed);

  const originalSetCollapsed = panel.setCollapsed;
  panel.setCollapsed = (value: boolean) => {
    originalSetCollapsed(value);
    void writeCollapsed(value);
  };

  doc.body.appendChild(host);
  return panel;
}