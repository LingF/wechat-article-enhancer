import { describe, expect, it } from 'vitest';

import {
  charWidth,
  computeShareLayout,
  formatDate,
  isWideChar,
  measureText,
  wrapText,
} from '@/share/layout';
import { SHARE_HEIGHT, SHARE_WIDTH } from '@/shared/constants';

describe('charWidth / measureText', () => {
  it('CJK 宽度约等于字号，ASCII 约 0.56 倍', () => {
    expect(isWideChar('中')).toBe(true);
    expect(isWideChar('，')).toBe(true);
    expect(isWideChar('a')).toBe(false);

    expect(charWidth('中', 50)).toBe(50);
    expect(charWidth('a', 50)).toBeCloseTo(28, 5);
    expect(measureText('中a', 50)).toBeCloseTo(78, 5);
  });
});

describe('wrapText', () => {
  it('按宽度折行，CJK 每行按字号计算', () => {
    expect(wrapText('中文中文', 100, 50)).toEqual(['中文', '中文']);
  });

  it('ASCII 按 0.56 倍字号折行', () => {
    expect(wrapText('aaaaaa', 100, 50)).toEqual(['aaa', 'aaa']);
  });

  it('超宽长串必须折行，不会产生超宽行', () => {
    const lines = wrapText('标'.repeat(300), 100, 50);

    expect(lines).toHaveLength(150);
    for (const line of lines) {
      expect(measureText(line, 50)).toBeLessThanOrEqual(100);
      expect(Array.from(line)).toHaveLength(2);
    }
  });

  it('保留显式换行', () => {
    expect(wrapText('第一行\n第二行', 1000, 50)).toEqual(['第一行', '第二行']);
  });

  it('段落空行、换行两侧空白、CRLF 都要真正断行，行内不残留换行符', () => {
    // 新 push() 会丢弃空行：段落空行只产生分行，不再输出空串。
    const cases = ['第一行\n\n第二行', '第一行\n  第二行', '第一行 \n第二行', '第一行\r\n第二行'];
    for (const text of cases) {
      const lines = wrapText(text, 1000, 50);
      expect(lines, JSON.stringify(text)).toEqual(['第一行', '第二行']);
      expect(lines.every((line) => !/[\r\n]/.test(line)), JSON.stringify(text)).toBe(true);
    }
  });

  it('英文单词整体折行，不从中间切开', () => {
    const text = '从0到1带你速通Google Antigravity，最新版完全攻略来了。';
    const lines = wrapText(text, 936, 72);

    // 折行只允许移动空白，不能丢字或把单词切成两半。
    expect(lines.join('')).toBe(text.replace(/\s+/g, ''));
    for (const word of text.match(/[A-Za-z0-9][A-Za-z0-9._\-+'/]*/g) ?? []) {
      expect(
        lines.some((line) => line.includes(word)),
        `英文词 ${word} 被换行切断了：${JSON.stringify(lines)}`,
      ).toBe(true);
    }
    expect(lines.some((line) => line.includes('Antigravity'))).toBe(true);
    for (const line of lines) expect(measureText(line, 72)).toBeLessThanOrEqual(936);
  });

  it('超长单词退化为逐字硬切，每行仍不超过最大宽度', () => {
    const text = 'a'.repeat(40);
    const lines = wrapText(text, 200, 20);

    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join('')).toBe(text);
    for (const line of lines) expect(measureText(line, 20)).toBeLessThanOrEqual(200);
  });

  it('避头标点跟着上一行走，不单独出现在行首', () => {
    const lines = wrapText('中文。中文', 100, 50);

    expect(lines[0]).toBe('中文。');
    expect(lines.every((line) => !/^[。，、；：？！）」』】》”’…·—～%]/.test(line))).toBe(true);
  });

  it('首尾空白丢弃、行尾空白 trimEnd，不产生只有空白的行', () => {
    expect(wrapText('  第一行   ', 1000, 50)).toEqual(['第一行']);
    expect(wrapText('中文 ', 100, 50)).toEqual(['中文']);
  });

  it('折行点上的空格不留在下一行行首', () => {
    // 「中文 中文」在 100px 下：空格本身超宽触发折行后，不能把空格带入行首。
    expect(wrapText('中文 中文', 100, 50)).toEqual(['中文', '中文']);
  });

  it('空串与纯空白返回空数组', () => {
    expect(wrapText('', 100, 50)).toEqual([]);
    expect(wrapText('   ', 100, 50)).toEqual([]);
  });

  it('恰好等于最大宽度时不提前折行', () => {
    expect(wrapText('中文', 100, 50)).toEqual(['中文']);
  });
});

describe('formatDate', () => {
  it('本地 Date 输出 YYYY-MM-DD，月/日补零', () => {
    expect(formatDate(new Date(2026, 11, 11))).toBe('2026-12-11');
    expect(formatDate(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(formatDate(new Date(2026, 0, 5, 23, 59, 59))).toBe('2026-01-05');
  });

  it('时间戳按本地时区格式化', () => {
    expect(formatDate(new Date(2026, 11, 11).getTime())).toBe('2026-12-11');
    expect(formatDate(new Date(2026, 0, 5, 8, 30).getTime())).toBe('2026-01-05');
  });
});

describe('computeShareLayout', () => {
  it('默认画布 1080×1440，内容区按 padding 收缩，含默认页脚', () => {
    const layout = computeShareLayout({ title: '文章标题', summary: '一句核心观点。' });

    expect(layout.width).toBe(SHARE_WIDTH);
    expect(layout.width).toBe(1080);
    expect(layout.height).toBe(SHARE_HEIGHT);
    expect(layout.height).toBe(1440);
    expect(layout.contentWidth).toBe(layout.width - layout.padding * 2);
    expect(layout.labelText).toBe('文章核心观点');
    expect(layout.footerText).toBe('来自公众号文章');
    expect(layout.footerText).not.toContain('·');
  });

  it('标题最多 3 行，可见文字不超出内容宽度', () => {
    const layout = computeShareLayout({ title: '标'.repeat(200), summary: '摘要' });

    expect(layout.titleLines).toHaveLength(3);
    for (const line of layout.titleLines) {
      expect(line.length).toBeGreaterThan(0);
      // 截断行末尾会追加省略号，省略号本身不计入折行宽度。
      const visible = line.endsWith('…') ? line.slice(0, -1) : line;
      expect(measureText(visible, layout.titleFont)).toBeLessThanOrEqual(layout.contentWidth);
    }
  });

  it('超长摘要最多 8 行，末行补省略号并标记 clipped', () => {
    const layout = computeShareLayout({ title: '标题', summary: '句'.repeat(400) });

    expect(layout.summaryLines.length).toBeGreaterThan(0);
    expect(layout.summaryLines.length).toBeLessThanOrEqual(8);
    expect(layout.summaryClipped).toBe(true);
    expect(layout.summaryLines[layout.summaryLines.length - 1].endsWith('…')).toBe(true);
  });

  it('短摘要不截断且保持单行', () => {
    const layout = computeShareLayout({ title: '标题', summary: '一句摘要。' });

    expect(layout.summaryClipped).toBe(false);
    expect(layout.summaryLines).toEqual(['一句摘要。']);
  });

  it('摘要字号取自候选集，空间不足时随内容变长而回退', () => {
    const candidates = [56, 50, 44, 38];
    const shortLayout = computeShareLayout({
      title: '文章标题',
      summary: '一句核心观点。',
      height: 800,
    });
    const longLayout = computeShareLayout({
      title: '文章标题',
      summary: '句'.repeat(400),
      height: 800,
    });

    expect(candidates).toContain(shortLayout.summaryFont);
    expect(candidates).toContain(longLayout.summaryFont);
    expect(shortLayout.summaryFont).toBe(56);
    expect(longLayout.summaryFont).toBeLessThan(shortLayout.summaryFont);
    expect(longLayout.summaryClipped).toBe(true);
  });

  it('二维码 124px、贴右对齐，说明文字在二维码左侧', () => {
    const layout = computeShareLayout({ title: '标题', summary: '摘要' });

    expect(layout.qrSize).toBe(124);
    expect(layout.qrX).toBe(layout.width - layout.padding - layout.qrSize);
    expect(layout.qrX + layout.qrSize).toBe(layout.width - layout.padding);
    expect(layout.qrX).toBeGreaterThanOrEqual(layout.padding);
    expect(layout.qrNoteRight).toBe(layout.qrX - 26);
    expect(layout.qrNoteLines).toEqual(['扫码阅读', '全文与出处']);
    expect(layout.qrNoteY).toBeGreaterThanOrEqual(layout.qrY);
    expect(layout.qrNoteY).toBeLessThan(layout.qrY + layout.qrSize);
    expect(layout.qrY).toBeGreaterThan(0);
    expect(layout.qrY + layout.qrSize).toBeLessThanOrEqual(layout.height);
  });

  const geometryCases = [
    { name: '短摘要', title: '文章标题', summary: '一句核心观点。' },
    { name: '长摘要（触发截断）', title: '文章标题', summary: '句'.repeat(400) },
    { name: '长标题 + 长摘要', title: '标'.repeat(200), summary: '句'.repeat(400) },
  ];

  it.each(geometryCases)('$name：内容块自上而下不重叠且不越出画布', ({ title, summary }) => {
    const layout = computeShareLayout({ title, summary, author: '增长实验室', date: '2026-12-11' });

    expect(layout.labelY).toBeGreaterThan(0);
    expect(layout.labelY).toBeLessThan(layout.titleY);
    expect(layout.titleY).toBeLessThan(layout.ruleY);
    expect(layout.ruleY).toBeLessThan(layout.summaryY);
    expect(layout.summaryY).toBeLessThan(layout.qrY);
    expect(layout.qrY).toBeLessThan(layout.footerY);
    expect(layout.footerY).toBeLessThan(layout.height);
    expect(layout.qrY + layout.qrSize).toBeLessThanOrEqual(layout.footerY);
    expect(layout.qrX).toBeGreaterThanOrEqual(layout.padding);
    expect(layout.qrX + layout.qrSize).toBeLessThanOrEqual(layout.width - layout.padding);
  });

  it('极端输入下画布高度仍固定为 1440', () => {
    const layout = computeShareLayout({ title: '标'.repeat(500), summary: '句'.repeat(5000) });

    expect(layout.height).toBe(SHARE_HEIGHT);
    expect(layout.titleLines).toHaveLength(3);
    expect(layout.summaryLines.length).toBeLessThanOrEqual(8);
    expect(layout.summaryClipped).toBe(true);
  });

  it('有作者与日期时页脚精确为「来源 · 日期」', () => {
    const layout = computeShareLayout({
      title: '标题',
      summary: '摘要',
      author: '增长实验室',
      date: '2026-12-11',
    });

    expect(layout.footerText).toBe('来自「增长实验室」 · 2026-12-11');
  });

  it('无作者但有日期时来源回落为公众号文章', () => {
    const layout = computeShareLayout({ title: '标题', summary: '摘要', date: '2026-12-11' });

    expect(layout.footerText).toBe('来自公众号文章 · 2026-12-11');
  });

  it('不传日期时页脚只有来源段，不含分隔点', () => {
    const withAuthor = computeShareLayout({ title: '标题', summary: '摘要', author: '增长实验室' });
    const withoutAuthor = computeShareLayout({ title: '标题', summary: '摘要' });

    expect(withAuthor.footerText).toBe('来自「增长实验室」');
    expect(withAuthor.footerText).not.toContain('·');
    expect(withoutAuthor.footerText).toBe('来自公众号文章');
    expect(withoutAuthor.footerText).not.toContain('·');
  });

  it('作者为空白时回落默认页脚，日期空白按未提供处理', () => {
    expect(
      computeShareLayout({ title: '标题', summary: '摘要', author: '   ', date: '  ' }).footerText,
    ).toBe('来自公众号文章');
  });

  it('作者与日期首尾空白会被去除后再拼接', () => {
    expect(
      computeShareLayout({
        title: '标题',
        summary: '摘要',
        author: ' 增长实验室 ',
        date: ' 2026-12-11 ',
      }).footerText,
    ).toBe('来自「增长实验室」 · 2026-12-11');
  });

  it('标题与摘要为空时不崩溃，仍返回完整画布', () => {
    const layout = computeShareLayout({ title: '', summary: '' });

    expect(layout.titleLines).toEqual([]);
    expect(layout.summaryLines).toEqual(['']);
    expect(layout.width).toBe(1080);
    expect(layout.height).toBe(1440);
    expect(layout.footerY).toBeLessThan(layout.height);
  });

  it('可自定义宽度与高度', () => {
    const layout = computeShareLayout({ title: '标题', summary: '摘要', width: 600, height: 1200 });

    expect(layout.width).toBe(600);
    expect(layout.height).toBe(1200);
    expect(layout.contentWidth).toBe(600 - layout.padding * 2);
    expect(layout.qrX + layout.qrSize).toBe(600 - layout.padding);
    expect(layout.qrY).toBeLessThanOrEqual(1200 - layout.padding);
  });
});