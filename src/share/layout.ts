/**
 * 分享图排版（小红书竖版 1080×1440，纯函数、可单测）。
 * 目标：内容占满视觉重心、二维码只在右侧作辅助、避免大块空白。
 */

import { SHARE_HEIGHT, SHARE_WIDTH } from '../shared/constants';

const CJK_PATTERN = /[\u2e80-\u9fff\u3000-\u303f\uff00-\uffef]/;

export function isWideChar(char: string): boolean {
  return CJK_PATTERN.test(char);
}

/** 估算字符宽度：中日韩与全角算一个字号，ASCII 约 0.56 个字号。 */
export function charWidth(char: string, fontSize: number): number {
  return isWideChar(char) ? fontSize : fontSize * 0.56;
}

export function measureText(text: string, fontSize: number): number {
  let width = 0;
  for (const char of Array.from(text)) width += charWidth(char, fontSize);
  return width;
}

/** 避头标点：不允许出现在行首（中文排版禁则）。 */
const NO_LINE_START = /^[。，、；：？！）」』】》”’…·—～%]$/;

/** 英文单词（含常见内部符号）作为一个不可拆分的折行单位。 */
const WORD_TOKEN = /[A-Za-z0-9][A-Za-z0-9._\-+'/]*|[^\S\r\n]+|[\s\S]/g;

/**
 * 按像素宽度折行；保留显式换行（\n / \r\n / 连续空行）。
 * - 英文/数字整词折行，不会把 Antigravity / description 从中间切开；
 * - 中文逐字折行；
 * - 基础避头：行首禁点跟着上一行走；
 * - 行首空白丢弃、行末空白 trim。
 */
export function wrapText(text: string, maxWidth: number, fontSize: number): string[] {
  const lines: string[] = [];
  let line = '';
  let width = 0;

  const push = () => {
    if (line.trim().length > 0) lines.push(line.trimEnd());
    line = '';
    width = 0;
  };

  // 先按换行切段：段与段之间强制断行（空段不产出空行）。
  const paragraphs = text.split(/\r\n|\r|\n/);
  for (let index = 0; index < paragraphs.length; index += 1) {
    for (const token of paragraphs[index].match(WORD_TOKEN) ?? []) {
      // 空白只作词间分隔：句首丢弃，行末放不下也丢弃。
      if (/^\s+$/.test(token)) {
        if (!line) continue;
        const spaceWidth = measureText(token, fontSize);
        if (width + spaceWidth > maxWidth) continue;
        line += token;
        width += spaceWidth;
        continue;
      }

      const tokenWidth = measureText(token, fontSize);
      if (line && width + tokenWidth > maxWidth) {
        if (NO_LINE_START.test(token)) {
          line += token;
          width += tokenWidth;
          continue;
        }
        push();
      }

      // 单个词比整行还宽（超长英文串/URL）：退化为逐字硬切。
      if (tokenWidth > maxWidth) {
        for (const char of Array.from(token)) {
          const size = charWidth(char, fontSize);
          if (line && width + size > maxWidth) push();
          line += char;
          width += size;
        }
        continue;
      }

      line += token;
      width += tokenWidth;
    }
    // 段落结束（最后一段除外）强制断行。
    if (index < paragraphs.length - 1) push();
  }

  if (line.trim().length > 0) lines.push(line.trimEnd());
  return lines;
}


export function clipLines(lines: string[], maxLines: number): { lines: string[]; clipped: boolean } {
  if (lines.length <= maxLines) return { lines, clipped: false };
  const kept = lines.slice(0, maxLines);
  // 末行补省略号，避免读者以为摘要到此为止。
  const last = kept[kept.length - 1] ?? '';
  kept[kept.length - 1] = last.replace(/[，、,;；:：]$/, '') + '…';
  return { lines: kept, clipped: true };
}

/** 生成日期文本（本地时区），格式 YYYY-MM-DD。 */
export function formatDate(input: number | Date): string {
  const date = input instanceof Date ? input : new Date(input);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export interface ShareLayoutInput {
  title: string;
  summary: string;
  author?: string;
  /** 生成日期文本（YYYY-MM-DD）；缺省不显示日期段。 */
  date?: string;
  width?: number;
  height?: number;
}

export interface ShareLayout {
  width: number;
  height: number;
  padding: number;
  contentWidth: number;

  /** 顶部小标签 */
  labelFont: number;
  labelY: number;
  labelText: string;

  titleFont: number;
  titleLines: string[];
  titleY: number;

  ruleY: number;
  ruleWidth: number;
  ruleHeight: number;

  summaryFont: number;
  summaryLines: string[];
  summaryY: number;
  summaryClipped: boolean;

  /** 二维码靠右对齐 */
  qrSize: number;
  qrX: number;
  qrY: number;
  /** 说明文字在二维码左侧，右对齐到该 x */
  qrNoteRight: number;
  qrNoteY: number;
  qrNoteFont: number;
  qrNoteLines: string[];

  footerFont: number;
  footerY: number;
  footerText: string;
}

const PADDING = 72;
const TOP_BAR = 14;

const LABEL_FONT = 26;
const LABEL_TEXT = '文章核心观点';

const TITLE_FONT = 72;
const TITLE_LINE_HEIGHT = 1.26;
const TITLE_MAX_LINES = 3;

const RULE_WIDTH = 72;
const RULE_HEIGHT = 6;

/** 摘要字号候选（从大到小）：内容少时自动放大，提升内容占比、压缩空白。 */
const SUMMARY_FONT_CANDIDATES = [56, 50, 44, 38];
const SUMMARY_LINE_HEIGHT = 1.9;
const SUMMARY_MAX_LINES = 8;

const QR_SIZE = 124;
const QR_NOTE_FONT = 23;
const QR_NOTE_GAP = 26;
const QR_NOTE_LINES = ['扫码阅读', '全文与出处'];

const FOOTER_FONT = 22;
const FOOTER_MARGIN = 64;

/** 四个间隙的基础值，剩余空间按比例注入，上限避免「一屏三行字」的失控留白。 */
const BASE_GAPS = [40, 40, 44, 64];
const MAX_EXTRA_GAP = 210;

export function computeShareLayout(input: ShareLayoutInput): ShareLayout {
  const width = input.width ?? SHARE_WIDTH;
  const height = input.height ?? SHARE_HEIGHT;
  const padding = PADDING;
  const contentWidth = width - padding * 2;

  const titleLines = clipLines(wrapText(input.title.trim(), contentWidth, TITLE_FONT), TITLE_MAX_LINES).lines;
  const titleHeight = titleLines.length * TITLE_FONT * TITLE_LINE_HEIGHT;

  const labelHeight = LABEL_FONT * 1.6;
  const footerHeight = FOOTER_FONT * 1.6;

  // 先估算除摘要外的固定高度，再在候选字号里选「能装下且最大」的那个。
  const fixedHeight =
    TOP_BAR +
    padding * 2 +
    labelHeight +
    titleHeight +
    RULE_HEIGHT +
    QR_SIZE +
    footerHeight +
    BASE_GAPS.reduce((sum, gap) => sum + gap, 0);
  const maxSummaryHeight = height - fixedHeight;

  let summaryFont = SUMMARY_FONT_CANDIDATES[SUMMARY_FONT_CANDIDATES.length - 1];
  let summaryLines: string[] = [''];
  let summaryClipped = false;
  for (const candidate of SUMMARY_FONT_CANDIDATES) {
    const maxLines = Math.max(
      2,
      Math.min(SUMMARY_MAX_LINES, Math.floor(maxSummaryHeight / (candidate * SUMMARY_LINE_HEIGHT))),
    );
    const wrapped = clipLines(wrapText(input.summary.trim(), contentWidth, candidate), maxLines);
    const heightAtCandidate = wrapped.lines.length * candidate * SUMMARY_LINE_HEIGHT;
    const isLast = candidate === SUMMARY_FONT_CANDIDATES[SUMMARY_FONT_CANDIDATES.length - 1];
    if (heightAtCandidate <= maxSummaryHeight || isLast) {
      summaryFont = candidate;
      summaryLines = wrapped.lines.length > 0 ? wrapped.lines : [''];
      summaryClipped = wrapped.clipped;
      break;
    }
  }
  const summaryHeight = summaryLines.length * summaryFont * SUMMARY_LINE_HEIGHT;

  const blocksHeight =
    labelHeight + titleHeight + RULE_HEIGHT + summaryHeight + QR_SIZE + footerHeight;
  const usableHeight = height - TOP_BAR - padding * 2;
  const spare = usableHeight - blocksHeight - BASE_GAPS.reduce((sum, gap) => sum + gap, 0);
  // 内容少时把空白摊到四个间隙里，而不是全堆在首尾。
  const extraPerGap = Math.min(MAX_EXTRA_GAP, Math.max(0, spare / BASE_GAPS.length));
  const gaps = BASE_GAPS.map((gap) => gap + extraPerGap);

  let cursor = TOP_BAR + padding;
  const labelY = cursor;
  cursor += labelHeight + gaps[0];

  const titleY = cursor;
  cursor += titleHeight + gaps[1];

  const ruleY = cursor;
  cursor += RULE_HEIGHT + gaps[2];

  const summaryY = cursor;
  cursor += summaryHeight + gaps[3];

  const qrY = cursor;

  // 若仍有剩余（内容极少），把整体在可用区域内垂直居中。
  const footerY = height - FOOTER_MARGIN;
  const blockBottom = qrY + QR_SIZE;
  const remaining = footerY - footerHeight - blockBottom;
  const shift = remaining > 0 ? Math.round(remaining / 2) : 0;

  const qrX = width - padding - QR_SIZE;
  const qrNoteRight = qrX - QR_NOTE_GAP;

  const author = (input.author ?? '').trim();
  const dateText = (input.date ?? '').trim();
  const source = author ? `来自「${author}」` : '来自公众号文章';
  const footerText = dateText ? `${source} · ${dateText}` : source;

  return {
    width,
    height,
    padding,
    contentWidth,
    labelFont: LABEL_FONT,
    labelY: labelY + shift,
    labelText: LABEL_TEXT,
    titleFont: TITLE_FONT,
    titleLines,
    titleY: titleY + shift,
    ruleY: ruleY + shift,
    ruleWidth: RULE_WIDTH,
    ruleHeight: RULE_HEIGHT,
    summaryFont,
    summaryLines,
    summaryY: summaryY + shift,
    summaryClipped,
    qrSize: QR_SIZE,
    qrX,
    qrY: qrY + shift,
    qrNoteRight,
    qrNoteY: qrY + shift + QR_SIZE / 2 - (QR_NOTE_FONT * 1.7) / 2,
    qrNoteFont: QR_NOTE_FONT,
    qrNoteLines: QR_NOTE_LINES,
    footerFont: FOOTER_FONT,
    footerY,
    footerText,
  };
}