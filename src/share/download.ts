/** canvas → Blob → 触发浏览器下载（在用户手势内调用）。 */

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('canvas toBlob returned null'));
    }, 'image/png');
  });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // 给浏览器一点时间开始下载再回收。
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** 从标题生成安全的文件名。 */
export function safeFilename(title: string, at: number): string {
  const base = title
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
  const stamp = new Date(at)
    .toISOString()
    .replace(/[-:T]/g, '')
    .slice(0, 14);
  return `${base || '公众号文章'}-${stamp}.png`;
}