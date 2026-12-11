/** 本地二维码矩阵生成（零网络请求）。 */

import qrcode from 'qrcode-generator';

export interface QrMatrix {
  size: number;
  /** isDark[row][col] */
  isDark: (row: number, col: number) => boolean;
}

/** 生成二维码矩阵；内容过长抛错（调用方降级为不画二维码）。 */
export function buildQrMatrix(text: string, level: 'L' | 'M' | 'Q' | 'H' = 'M'): QrMatrix {
  const qr = qrcode(0, level);
  qr.addData(text);
  qr.make();
  const size = qr.getModuleCount();
  return { size, isDark: (row, col) => qr.isDark(row, col) };
}