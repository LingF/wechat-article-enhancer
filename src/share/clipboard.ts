/** 把 PNG Blob 写入剪贴板（内容脚本需在用户手势内调用）。 */

export async function copyPngToClipboard(blob: Blob): Promise<boolean> {
  try {
    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) return false;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}

/** 预览：把 Blob 转成可用于 <img> 的 objectURL，调用方负责 revoke。 */
export function blobToObjectUrl(blob: Blob): string {
  return URL.createObjectURL(blob);
}