import { afterEach, describe, expect, it } from 'vitest';

import {
  cleanHeadingText,
  dedupeHeadings,
  extractToc,
  isUsableHeading,
  shouldShowToc,
  type HeadingCandidate,
} from '@/content/toc';
import { fixtureDocument } from './helpers/fixture';

function heading(text: string, level = 2): HeadingCandidate {
  return { level, text };
}

describe('cleanHeadingText', () => {
  it('压缩空白并把 \u00a0 变成普通空格', () => {
    expect(cleanHeadingText('  标题\u00a0\u00a0  测试  ')).toBe('标题 测试');
  });

  it('去掉行首的 ·•-—*># 等装饰符号', () => {
    expect(cleanHeadingText('· 小标题')).toBe('小标题');
    expect(cleanHeadingText('• 列表标题')).toBe('列表标题');
    expect(cleanHeadingText('- 连字符标题')).toBe('连字符标题');
    expect(cleanHeadingText('—— 破折号标题')).toBe('破折号标题');
    expect(cleanHeadingText('> 引用标题')).toBe('引用标题');
    expect(cleanHeadingText('* 星号标题')).toBe('星号标题');
    expect(cleanHeadingText('# 井号标题')).toBe('井号标题');
  });

  it('保留中间和结尾的装饰符号，只处理行首', () => {
    expect(cleanHeadingText('关于 A · B')).toBe('关于 A · B');
  });

  it('空串与纯空白返回空串', () => {
    expect(cleanHeadingText('')).toBe('');
    expect(cleanHeadingText('   \u00a0  ')).toBe('');
  });
});

describe('isUsableHeading', () => {
  it('长度必须在 2..40 之间', () => {
    expect(isUsableHeading('一')).toBe(false);
    expect(isUsableHeading('标题')).toBe(true);
    expect(isUsableHeading('标'.repeat(40))).toBe(true);
    expect(isUsableHeading('标'.repeat(41))).toBe(false);
  });

  it('陈述/感叹/分号结尾的句子不是标题', () => {
    expect(isUsableHeading('这是正文里的一句话。')).toBe(false);
    expect(isUsableHeading('真的吗！')).toBe(false);
    expect(isUsableHeading('分号结束；')).toBe(false);
  });

  it('问号结尾是常见标题形式，保持通过', () => {
    expect(isUsableHeading('为什么呢？')).toBe(true);
    expect(isUsableHeading('English sentence?')).toBe(true);
  });

  it('引导关注/广告/声明类噪声标题被判 false', () => {
    for (const text of [
      '点击关注我们',
      '关注公众号',
      '长按识别二维码',
      '扫码领取资料',
      '识别图中二维码',
      '广告',
      '转载声明',
      '声明',
      '责任编辑：张三',
    ]) {
      expect(isUsableHeading(text), text).toBe(false);
    }
  });

  it('纯数字或纯标点不是标题', () => {
    expect(isUsableHeading('2024')).toBe(false);
    expect(isUsableHeading('12345678')).toBe(false);
    expect(isUsableHeading('——')).toBe(false);
    expect(isUsableHeading('!!!')).toBe(false);
  });

  it('中文或英文标题通过', () => {
    expect(isUsableHeading('核心观点')).toBe(true);
    expect(isUsableHeading('Part 1')).toBe(true);
  });
});

describe('dedupeHeadings', () => {
  it('相邻相同文本只留第一个，非相邻重复保留', () => {
    const result = dedupeHeadings([heading('A'), heading('A', 3), heading('B'), heading('A')]);
    expect(result).toEqual([heading('A'), heading('B'), heading('A')]);
  });

  it('空数组返回空数组', () => {
    expect(dedupeHeadings([])).toEqual([]);
  });
});

describe('shouldShowToc', () => {
  it('去重后至少 3 条才显示', () => {
    expect(shouldShowToc([heading('A'), heading('B'), heading('C')])).toBe(true);
    expect(shouldShowToc([heading('A'), heading('A'), heading('B')])).toBe(false);
    expect(shouldShowToc([])).toBe(false);
  });

  it('minItems 可覆盖默认阈值', () => {
    expect(shouldShowToc([heading('A'), heading('B')], 2)).toBe(true);
    expect(shouldShowToc([heading('A'), heading('A')], 2)).toBe(false);
  });

  it('按去重后的数量判断：相邻重复不凑数', () => {
    const candidates = [heading('重复标题'), heading('重复标题'), heading('另一个')];

    expect(dedupeHeadings(candidates)).toHaveLength(2);
    expect(shouldShowToc(candidates)).toBe(false);
  });
});

describe('extractToc', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  function render(html: string): HTMLElement {
    const root = document.createElement('div');
    root.id = 'js_content';
    root.innerHTML = html;
    document.body.append(root);
    return root;
  }

  it('收录 h2/h3 与整段加粗段落，并给出正确层级与文档顺序', () => {
    const root = render(`
      <h2>一、整体结构</h2>
      <p>正文段落</p>
      <h3>1. 子标题</h3>
      <h3>2. 另一个子标题</h3>
      <p><strong>整段加粗小标题</strong></p>
    `);

    const entries = extractToc(root);

    expect(entries.map((entry) => entry.text)).toEqual([
      '一、整体结构',
      '1. 子标题',
      '2. 另一个子标题',
      '整段加粗小标题',
    ]);
    expect(entries.map((entry) => entry.level)).toEqual([2, 3, 3, 3]);
    expect(entries.map((entry) => entry.element.tagName)).toEqual(['H2', 'H3', 'H3', 'P']);
  });

  it('相邻重复标题只保留第一条（回归）', () => {
    const root = render(`
      <h2>重复标题</h2>
      <h2>重复标题</h2>
      <h3>另一个</h3>
      <h3>第三个</h3>
    `);

    const entries = extractToc(root);

    expect(entries.map((entry) => entry.text)).toEqual(['重复标题', '另一个', '第三个']);
    expect(entries.map((entry) => entry.level)).toEqual([2, 3, 3]);
  });

  it('非相邻重复标题按文本去重，只保留首次出现（新契约）', () => {
    const root = render(`
      <h2>甲标题</h2>
      <h3>乙标题</h3>
      <h2>甲标题</h2>
    `);

    const entries = extractToc(root);

    expect(entries.map((entry) => entry.text)).toEqual(['甲标题', '乙标题']);
    expect(entries.map((entry) => entry.level)).toEqual([2, 3]);
  });

  it('只收录整段加粗的段落，部分加粗不算标题', () => {
    const root = render(`
      <p>一些文字 <strong>强调</strong> 更多文字</p>
      <p><strong>点击关注我们</strong></p>
      <p><strong>真正的小标题</strong></p>
    `);

    const entries = extractToc(root);

    expect(entries.map((entry) => entry.text)).toEqual(['真正的小标题']);
  });

  it('噪声段落被过滤，标题层级来自标签名', () => {
    const root = render(`
      <p><strong>点击上方蓝字关注我们</strong></p>
      <h4>四级标题</h4>
      <h3>三级标题</h3>
    `);

    const entries = extractToc(root);

    expect(entries.map((entry) => entry.text)).toEqual(['四级标题', '三级标题']);
    expect(entries.map((entry) => entry.level)).toEqual([4, 3]);
  });

  it('从公众号结构样张中提取标题，顺序与原文档一致', () => {
    const doc = fixtureDocument('wechat-article.html');
    const root = doc.querySelector<HTMLElement>('#js_content');
    expect(root).not.toBeNull();

    const entries = extractToc(root as HTMLElement);

    expect(entries.map((entry) => entry.text)).toEqual([
      '一、先把章节结构立起来',
      '1. 用标题切分内容',
      '2. 控制标题层级',
      '小结：结构优先',
    ]);
    expect(entries.map((entry) => entry.level)).toEqual([2, 3, 3, 3]);
    expect(shouldShowToc(entries)).toBe(true);
  });

  it('空容器返回空数组', () => {
    const root = render('<p>只有正文，没有任何标题。</p>');
    expect(extractToc(root)).toEqual([]);
  });
});