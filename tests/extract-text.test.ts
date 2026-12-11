import { afterEach, describe, expect, it } from 'vitest';

import { extractPlainText, textForPrompt, truncateToLimit } from '@/content/extract-text';
import { BODY_TEXT_LIMIT } from '@/shared/constants';
import { fixtureDocument } from './helpers/fixture';

function render(html: string): HTMLElement {
  const root = document.createElement('div');
  root.id = 'js_content';
  root.innerHTML = html;
  document.body.append(root);
  return root;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('extractPlainText', () => {
  it('段落之间用换行连接', () => {
    const root = render('<p>第一段</p><p>第二段</p>');

    expect(extractPlainText(root)).toBe('第一段\n第二段');
  });

  it('段落内的 \u00a0 变普通空格，空白被压缩', () => {
    const root = render('<p>前面\u00a0\u00a0中间</p>');

    expect(extractPlainText(root)).toBe('前面 中间');
  });

  it('排除 script 与 style 的内容', () => {
    const root = render(`
      <p>正文</p>
      <script>window.secret = 'script-noise';</script>
      <style>.x { color: red; }</style>
    `);

    const text = extractPlainText(root);

    expect(text).toBe('正文');
    expect(text).not.toContain('script-noise');
    expect(text).not.toContain('color');
  });

  it('标题与段落各自成块，按文档顺序输出', () => {
    const root = render('<h2>标题</h2><p>正文</p><h3>子标题</h3>');

    expect(extractPlainText(root)).toBe('标题\n正文\n子标题');
  });

  it('整段加粗的段落与下一段分行（回归）', () => {
    const root = render('<p><strong>小结</strong></p><p>下一段</p>');

    expect(extractPlainText(root)).toBe('小结\n下一段');
  });

  it('段落内被 span 包裹的文本不会与下一段粘连（回归）', () => {
    const root = render('<p><span>前缀</span>正文</p><p>第二段</p>');

    expect(extractPlainText(root)).toBe('前缀正文\n第二段');
  });

  it('同一段落内的内联元素之间不插换行', () => {
    const root = render('<p>前<span>中</span>后</p>');

    expect(extractPlainText(root)).toBe('前中后');
  });

  it('同段落内的 <br> 产生换行（回归）', () => {
    const root = render('<p>第一行<br>第二行</p>');

    expect(extractPlainText(root)).toBe('第一行\n第二行');
  });

  it('多个连续 <br> 不产生多余空行（回归）', () => {
    const root = render('<p>a<br><br>b</p>');

    const text = extractPlainText(root);

    expect(text).toBe('a\nb');
    expect(text.split('\n')).toHaveLength(2);
    expect(text).not.toContain('\n\n');
  });

  it('空容器返回空串', () => {
    expect(extractPlainText(render(''))).toBe('');
    expect(extractPlainText(render('<p>\u00a0\u00a0</p>'))).toBe('');
  });

  it('从公众号结构样张中抽取正文，排除脚本与噪声', () => {
    const doc = fixtureDocument('wechat-article.html');
    const root = doc.querySelector<HTMLElement>('#js_content');
    expect(root).not.toBeNull();

    const text = extractPlainText(root as HTMLElement);

    expect(text).toBe(
      [
        '很多公众号文章写得很长，读者却找不到重点。',
        '一、先把章节结构立起来',
        '章节导航解决的是「我在哪」的问题。',
        '1. 用标题切分内容',
        '每 300 到 500 字设置一个小标题 读者更容易停下来。',
        '2. 控制标题层级',
        '层级不超过三层，避免目录过长。',
        '把结构做好，再考虑视觉。',
        '点击上方蓝字关注我们',
        '小结：结构优先',
      ].join('\n'),
    );
    expect(text).not.toContain('should-not-appear');
    expect(text).not.toContain('\u00a0');
  });
});

describe('truncateToLimit', () => {
  it('长度恰好等于 limit 时不截断', () => {
    expect(truncateToLimit('abc', 3)).toEqual({ text: 'abc', truncated: false });
  });

  it('未超限时原样返回（含默认上限）', () => {
    expect(truncateToLimit('中文', 10)).toEqual({ text: '中文', truncated: false });
    expect(truncateToLimit('中文')).toEqual({ text: '中文', truncated: false });
  });

  it('超限时保留开头并标记 truncated', () => {
    expect(truncateToLimit('中文测试', 3)).toEqual({ text: '中文测', truncated: true });
  });

  it('按 Unicode 码点截断，不切坏 emoji 代理对', () => {
    const result = truncateToLimit('😀😀😀', 2);

    expect(result.truncated).toBe(true);
    expect(Array.from(result.text)).toEqual(['😀', '😀']);
    // 两个完整 emoji 共 4 个 UTF-16 码元；被切坏时会是 3 个或出现孤立代理项。
    expect(result.text.length).toBe(4);
    expect(result.text).toBe('😀😀');
  });

  it('limit 为 0 时返回空串并标记截断', () => {
    expect(truncateToLimit('abc', 0)).toEqual({ text: '', truncated: true });
  });
});

describe('textForPrompt', () => {
  it('默认上限 8000：8500 字正文被截到 8000', () => {
    const root = render(`<p>${'字'.repeat(8500)}</p>`);

    const result = textForPrompt(root);

    expect(result.truncated).toBe(true);
    expect(Array.from(result.text).length).toBe(BODY_TEXT_LIMIT);
    expect(result.text).toBe('字'.repeat(BODY_TEXT_LIMIT));
  });

  it('未超上限时 truncated=false', () => {
    const result = textForPrompt(render('<p>短正文</p>'));

    expect(result).toEqual({ text: '短正文', truncated: false });
  });
});