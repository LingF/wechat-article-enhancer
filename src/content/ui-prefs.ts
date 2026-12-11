/** 折叠态的本地持久化（chrome.storage.local，页面侧直接读写）。 */

export const UI_COLLAPSED_KEY = 'wae.ui.collapsed';

export async function readCollapsed(): Promise<boolean> {
  try {
    const record = await chrome.storage.local.get([UI_COLLAPSED_KEY]);
    return record[UI_COLLAPSED_KEY] === true;
  } catch {
    return false;
  }
}

export async function writeCollapsed(value: boolean): Promise<void> {
  try {
    await chrome.storage.local.set({ [UI_COLLAPSED_KEY]: value });
  } catch {
    // 折叠态写入失败不影响主流程。
  }
}