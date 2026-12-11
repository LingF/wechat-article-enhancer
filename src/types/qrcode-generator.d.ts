declare module 'qrcode-generator' {
  export interface QRCode {
    addData(data: string, mode?: string): void;
    make(): void;
    getModuleCount(): number;
    isDark(row: number, col: number): boolean;
    createDataURL(cellSize?: number, margin?: number): string;
  }

  export type ErrorCorrectionLevel = 'L' | 'M' | 'Q' | 'H';

  export default function qrcode(typeNumber: number, errorCorrectionLevel: ErrorCorrectionLevel): QRCode;
}