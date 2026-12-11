import { afterEach, describe, expect, it } from 'vitest';

import { shouldAutoIndex } from '@/content/sidebar/Panel';
import {
  classifyHeading,
  cleanHeadingText,
  estimateBaseFontSize,
  extractToc,
  hasStrongContrast,
  isLinkBlue,
  isSignificantBackground,
  readVisual,
  type VisualSignature,
} from '@/content/toc';

function visual(overrides: Partial<VisualSignature> = {}): VisualSignature {
  return {
    fontSize: 0,
    color: '',
    backgroundColor: '',
    strongFills: false,
    hasTitleRole: false,
    hasLink: false,
    hasSectionMarker: false,
    ...overrides,
  };
}

function render(html: string): HTMLElement {
  const root = document.createElement('div');
  root.id = 'js_content';
  root.innerHTML = html;
  document.body.append(root);
  return root;
}

/** 22 个字符的普通正文；累计 10 段即可超过 200 字的基准样本门槛。 */
const BASE_BODY_TEXT = '这是一段用来估算正文基准字号的普通正文内容。';

function bodyParagraphs(count: number): string {
  return `<p style="font-size:15px">${BASE_BODY_TEXT}</p>`.repeat(count);
}

describe('cleanHeadingText（装饰符号剥离）', () => {
  it('剥掉开头的制表/块元素与几何图形符号', () => {
    expect(cleanHeadingText('▐  从可观察错误开始')).toBe('从可观察错误开始');
    expect(cleanHeadingText('■标题')).toBe('标题');
    expect(cleanHeadingText('● 标题')).toBe('标题');
    expect(cleanHeadingText('◆标题')).toBe('标题');
  });

  it('剥掉 ★ 等装饰符号', () => {
    expect(cleanHeadingText('★ 重要')).toBe('重要');
  });

  it('前导空格不影响符号剥离', () => {
    expect(cleanHeadingText('  ▐ 标题')).toBe('标题');
  });

  it('普通正文原样保留', () => {
    expect(cleanHeadingText('正文内容')).toBe('正文内容');
  });
});

describe('readVisual', () => {
  it('识别开头的装饰符号（含前导空白）', () => {
    const block = document.createElement('p');
    block.innerHTML = '<span style="font-size:17px">▐  小节</span>';

    expect(readVisual(block).hasSectionMarker).toBe(true);
  });

  it('普通段落不带装饰符号', () => {
    const block = document.createElement('p');
    block.textContent = '正文内容';

    expect(readVisual(block).hasSectionMarker).toBe(false);
  });

  it('• 与 · 列表符号不算装饰标记（避免正文列表进目录）', () => {
    const bullet = document.createElement('p');
    bullet.textContent = '• 列表项一';
    expect(readVisual(bullet).hasSectionMarker).toBe(false);

    const middleDot = document.createElement('p');
    middleDot.textContent = '· 小标题';
    expect(readVisual(middleDot).hasSectionMarker).toBe(false);
  });
});

describe('classifyHeading', () => {
  it('h2 直接按标签返回层级 2', () => {
    expect(classifyHeading({ tag: 'h2', text: '一、整体结构', visual: visual({ fontSize: 16 }) })).toBe(2);
  });

  it('data-role="title" 的排版块识别为 2', () => {
    expect(
      classifyHeading({
        tag: 'p',
        text: '安装步骤',
        visual: visual({
          fontSize: 17,
          color: 'rgb(0, 0, 0)',
          backgroundColor: 'rgb(232, 244, 255)',
          hasTitleRole: true,
        }),
      }),
    ).toBe(2);
  });

  it('真实案例 1：24px 黑底白字识别为 2', () => {
    expect(
      classifyHeading({
        tag: 'p',
        text: '一、安装',
        visual: visual({
          fontSize: 24,
          color: 'rgb(255, 255, 255)',
          backgroundColor: 'rgb(0, 0, 0)',
        }),
      }),
    ).toBe(2);
  });

  it('真实案例 2：17px 深蓝底白字识别为 3', () => {
    expect(
      classifyHeading({
        tag: 'section',
        text: '商家：',
        visual: visual({
          fontSize: 17,
          color: 'rgb(255, 255, 255)',
          backgroundColor: 'rgb(0, 122, 170)',
        }),
      }),
    ).toBe(3);
  });

  it('16px 无背景的正文不算标题', () => {
    expect(
      classifyHeading({ tag: 'p', text: '正文里的一句话', visual: visual({ fontSize: 16 }) }),
    ).toBeNull();
  });

  it('字号 20px 是放大标题的边界，19px 不算', () => {
    expect(classifyHeading({ tag: 'p', text: '边界标题', visual: visual({ fontSize: 20 }) })).toBe(2);
    expect(classifyHeading({ tag: 'p', text: '边界标题', visual: visual({ fontSize: 19 }) })).toBeNull();
  });

  it('整段加粗且不超过 20 字识别为 3', () => {
    expect(
      classifyHeading({
        tag: 'p',
        text: '六字加粗标题',
        visual: visual({ fontSize: 16, strongFills: true, color: 'rgb(0, 0, 0)' }),
      }),
    ).toBe(3);
    expect(
      classifyHeading({ tag: 'p', text: '标'.repeat(20), visual: visual({ strongFills: true }) }),
    ).toBe(3);
  });

  it('整段加粗但超过 20 字视为强调，不算标题', () => {
    expect(
      classifyHeading({ tag: 'p', text: '标'.repeat(30), visual: visual({ fontSize: 16, strongFills: true }) }),
    ).toBeNull();
  });

  it('文本被链接包裹时即使有标题样式也不算标题', () => {
    expect(classifyHeading({ tag: 'h2', text: '相关推荐', visual: visual({ hasLink: true }) })).toBeNull();
    expect(
      classifyHeading({
        tag: 'p',
        text: '往期精选文章',
        visual: visual({ strongFills: true, hasLink: true }),
      }),
    ).toBeNull();
  });

  it('互动引导与陈述句结尾被文本规则排除', () => {
    expect(
      classifyHeading({ tag: 'p', text: '点亮在看', visual: visual({ strongFills: true }) }),
    ).toBeNull();
    expect(
      classifyHeading({ tag: 'p', text: '这是正文里的一句话。', visual: visual({ fontSize: 24 }) }),
    ).toBeNull();
  });

  it('装饰符号优先于字号：放大的 ▐ 小节仍为 3', () => {
    expect(
      classifyHeading({
        tag: 'p',
        text: '从可观察错误开始',
        visual: visual({ hasSectionMarker: true, fontSize: 17 }),
        baseFontSize: 15,
      }),
    ).toBe(3);
  });

  it('相对正文大 2px 识别为 2', () => {
    expect(
      classifyHeading({
        tag: 'p',
        text: '从可观察错误开始',
        visual: visual({ fontSize: 17 }),
        baseFontSize: 15,
      }),
    ).toBe(2);
  });

  it('相对字号下边界：只大 1px 不算标题', () => {
    expect(
      classifyHeading({
        tag: 'p',
        text: '从可观察错误开始',
        visual: visual({ fontSize: 16 }),
        baseFontSize: 15,
      }),
    ).toBeNull();
  });

  // 裁决：相对窗口只用于识别「跟随正文缩放」的标题；>=20px 的绝对兜底必须保留，
  // 兼顾 base 估算失败（base=0）与作者刻意放大字号的大标题。正文里 30px 的短文本
  // 更像大标题，而不是引语（引语通常更长且带句末标点，已被 isUsableHeading 过滤）。
  it('超出相对窗口但 ≥20px 仍按绝对兜底识别', () => {
    expect(
      classifyHeading({
        tag: 'p',
        text: '从可观察错误开始',
        visual: visual({ fontSize: 30 }),
        baseFontSize: 15,
      }),
    ).toBe(2);
  });

  it('• 列表符号不算章节标记（避免正文列表进目录）', () => {
    expect(
      classifyHeading({
        tag: 'p',
        text: '列表项一',
        visual: visual({ hasSectionMarker: false }),
        baseFontSize: 15,
      }),
    ).toBeNull();
  });

  it('基准未知时不启用相对字号，但绝对字号兜底仍生效', () => {
    expect(
      classifyHeading({
        tag: 'p',
        text: '从可观察错误开始',
        visual: visual({ fontSize: 17 }),
        baseFontSize: 0,
      }),
    ).toBeNull();
    expect(
      classifyHeading({
        tag: 'p',
        text: '从可观察错误开始',
        visual: visual({ fontSize: 24 }),
        baseFontSize: 0,
      }),
    ).toBe(2);
  });
});

describe('estimateBaseFontSize', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('按字符数加权取正文众数：15px 正文返回 15', () => {
    const root = render(`
      ${bodyParagraphs(10)}
      <p style="font-size:17px">大章节</p>
    `);

    expect(estimateBaseFontSize(root)).toBe(15);
  });

  it('总样本不足 200 字时返回 0（不启用相对字号）', () => {
    const root = render(`<p style="font-size:15px">${BASE_BODY_TEXT}</p>`);

    expect(estimateBaseFontSize(root)).toBe(0);
  });

  it('15px 与 17px 混合时按字符数多数取 15', () => {
    const root = render(`
      ${bodyParagraphs(10)}
      <p style="font-size:17px">${'较长的十七号正文内容'.repeat(3)}</p>
    `);

    expect(estimateBaseFontSize(root)).toBe(15);
  });
});

describe('isSignificantBackground', () => {
  it('透明与近白色背景都不算显著', () => {
    for (const bg of ['transparent', 'rgba(0, 0, 0, 0)', 'rgb(255, 255, 255)', 'rgb(250, 250, 250)']) {
      expect(isSignificantBackground(bg), bg).toBe(false);
    }
  });

  it('黑色与深蓝背景算显著', () => {
    expect(isSignificantBackground('rgb(0, 0, 0)')).toBe(true);
    expect(isSignificantBackground('rgb(0, 122, 170)')).toBe(true);
  });

  it('低不透明度背景不算显著', () => {
    expect(isSignificantBackground('rgba(0, 0, 0, 0.1)')).toBe(false);
  });
});

describe('hasStrongContrast', () => {
  it('白字黑底对比强', () => {
    expect(hasStrongContrast('rgb(255, 255, 255)', 'rgb(0, 0, 0)')).toBe(true);
  });

  it('白字浅灰底对比不足', () => {
    expect(hasStrongContrast('rgb(255, 255, 255)', 'rgb(230, 230, 230)')).toBe(false);
  });

  it('颜色解析失败时判为对比不足', () => {
    expect(hasStrongContrast('', 'rgb(0, 0, 0)')).toBe(false);
  });
});

describe('isLinkBlue', () => {
  it('微信链接蓝被识别', () => {
    expect(isLinkBlue('rgb(0, 82, 255)')).toBe(true);
  });

  it('黑色与深蓝背景色都不是链接蓝', () => {
    expect(isLinkBlue('rgb(0, 0, 0)')).toBe(false);
    expect(isLinkBlue('rgb(0, 122, 170)')).toBe(false);
  });

  it('空值返回 false', () => {
    expect(isLinkBlue('')).toBe(false);
  });
});

describe('extractToc（视觉信号）', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  /** 真实案例 1：公众号常见的黑色反色块小标题。 */
  function darkHeading(text: string): string {
    return `<p style="margin-top:24px;margin-bottom:16px"><span><span style="font-size:24px;background-color:rgb(0,0,0);color:rgb(255,255,255);font-weight:bold">${text}</span></span></p>`;
  }

  /** 真实案例 2：深蓝反色块，字号不放大，只能靠背景 + 对比识别。 */
  function blueHeading(text: string): string {
    return `<section><span><span style="background-color:rgb(0,122,170);color:rgb(255,255,255);font-weight:bold">${text}</span></span></section>`;
  }

  it('真实案例 1：24px 黑底白字段落被识别，普通 16px 正文被忽略', () => {
    const root = render(`
      ${darkHeading('一、安装')}
      <p style="font-size:16px">正文里的一句话，描述安装过程</p>
      ${darkHeading('二、配置')}
      <p style="font-size:16px">正文里的一句话，描述配置过程</p>
      ${darkHeading('三、使用')}
    `);

    const entries = extractToc(root);

    expect(entries.map((entry) => entry.text)).toEqual(['一、安装', '二、配置', '三、使用']);
    expect(entries.map((entry) => entry.level)).toEqual([2, 2, 2]);
    expect(entries.map((entry) => entry.text)).not.toContain('正文里的一句话，描述安装过程');
  });

  it('真实案例 2：深蓝底白字块能被识别为 level 3', () => {
    const root = render(`${blueHeading('商家：')}${blueHeading('买家：')}${blueHeading('平台：')}`);

    const entries = extractToc(root);

    expect(entries.map((entry) => entry.text)).toEqual(['商家：', '买家：', '平台：']);
    expect(entries.map((entry) => entry.level)).toEqual([3, 3, 3]);
  });

  it('外层块承载深色背景、内层 span 无内联样式时仍能识别（回归）', () => {
    const root = render(
      '<p style="background-color:rgb(0,0,0);color:rgb(255,255,255)"><span>反色标题</span></p>',
    );

    const entries = extractToc(root);

    expect(entries.map((entry) => entry.text)).toEqual(['反色标题']);
    expect(entries.map((entry) => entry.level)).toEqual([3]);
  });

  it('内层 span 显式写 rgba(0,0,0,0) 透明背景时仍沿用外层深色底（回归）', () => {
    const root = render(
      '<p style="background-color:rgb(0,0,0);color:rgb(255,255,255)"><span style="background-color:rgba(0,0,0,0)">反色标题</span></p>',
    );

    const entries = extractToc(root);

    expect(entries.map((entry) => entry.text)).toEqual(['反色标题']);
    expect(entries.map((entry) => entry.level)).toEqual([3]);
  });

  it('五层嵌套 data-role="title" 只保留最内层一条', () => {
    const root = render(`
      <section data-role="title"><section data-role="title"><section data-role="title"><section data-role="title"><section data-role="title">同一段文字</section></section></section></section></section>
    `);

    const entries = extractToc(root);

    expect(entries).toHaveLength(1);
    expect(entries[0].text).toBe('同一段文字');
    expect(entries[0].element.querySelector('[data-role="title"]')).toBeNull();
  });

  it('整段加粗短标题保留，链接包裹的推荐标题被排除', () => {
    const root = render(`
      <p><strong>短标题</strong></p>
      <p><strong><a href="#">顺丰：深表歉意，涉事人员全部停职</a></strong></p>
    `);

    const entries = extractToc(root);

    expect(entries.map((entry) => entry.text)).toEqual(['短标题']);
    expect(entries.map((entry) => entry.level)).toEqual([3]);
  });

  it('问号结尾的标题被保留', () => {
    const root = render('<h2>竞品崛起，中国市场优势不再？</h2>');

    const entries = extractToc(root);

    expect(entries.map((entry) => entry.text)).toEqual(['竞品崛起，中国市场优势不再？']);
    expect(entries.map((entry) => entry.level)).toEqual([2]);
  });

  it('正文基准 15px 时，17px 大章为 L2、▐ 小节为 L3，且顺序与文档一致', () => {
    const root = render(`
      ${bodyParagraphs(10)}
      <p style="font-size:17px">大章节1</p>
      <p style="font-size:16px">▐ 小节1</p>
      ${bodyParagraphs(2)}
      <p style="font-size:17px">大章节2</p>
      <p style="font-size:16px">▐ 小节2</p>
    `);

    const entries = extractToc(root);

    expect(entries.map((entry) => entry.text)).toEqual(['大章节1', '小节1', '大章节2', '小节2']);
    expect(entries.map((entry) => entry.level)).toEqual([2, 3, 2, 3]);
  });

  it('表格子树里的放大文本不算章节', () => {
    const root = render(`
      ${bodyParagraphs(10)}
      <table><tr><td><p style="font-size:24px">表格里的短文本</p></td></tr></table>
    `);

    expect(extractToc(root)).toEqual([]);
  });

  it('图片说明（figure/figcaption）里的放大文本不算章节', () => {
    const root = render(`
      ${bodyParagraphs(10)}
      <figure><figcaption><p style="font-size:24px">图注</p></figcaption></figure>
    `);

    expect(extractToc(root)).toEqual([]);
  });

  it('行首 • / · 的正文列表项不进入目录（回归）', () => {
    const root = render(`
      ${bodyParagraphs(10)}
      <p style="font-size:15px">• 列表项一</p>
      <p style="font-size:15px">· 列表项二</p>
    `);

    expect(extractToc(root)).toEqual([]);
  });
});

interface AutoIndexCase {
  name: string;
  entries: Array<{ level: number; text: string }>;
  expected: boolean;
}

const AUTO_INDEX_CASES: AutoIndexCase[] = [
  {
    name: '3 条无编号一级 → 自动编号',
    entries: [
      { level: 2, text: '前言' },
      { level: 2, text: '核心方法' },
      { level: 2, text: '总结' },
    ],
    expected: true,
  },
  {
    name: '一级全是中文顿号编号（一、二、）→ 不叠加',
    entries: [
      { level: 2, text: '一、安装' },
      { level: 2, text: '二、认识界面' },
    ],
    expected: false,
  },
  {
    name: '一级全是阿拉伯数字编号（1. 2. 3.）→ 不叠加',
    entries: [
      { level: 2, text: '1. 背景' },
      { level: 2, text: '2. 方法' },
      { level: 2, text: '3. 结论' },
    ],
    expected: false,
  },
  {
    name: '两位数字 + 空格编号（01 前言 / 02 方法）→ 不叠加',
    entries: [
      { level: 2, text: '01 前言' },
      { level: 2, text: '02 方法' },
    ],
    expected: false,
  },
  {
    name: '一位数字 + 空格编号（1 前言 / 2 方法）→ 不叠加',
    entries: [
      { level: 2, text: '1 前言' },
      { level: 2, text: '2 方法' },
    ],
    expected: false,
  },
  {
    name: '数字 + 空格后接量词（3 个方法提升效率）不算编号 → 自动编号',
    entries: [
      { level: 2, text: '3 个方法提升效率' },
      { level: 2, text: '前言' },
    ],
    expected: true,
  },
  {
    name: '数字 + 空格后接日期（1 月总结）不算编号 → 自动编号',
    entries: [
      { level: 2, text: '1 月总结' },
      { level: 2, text: '部署' },
    ],
    expected: true,
  },
  {
    name: '数字 + 空格后接年份单位（10 年经验）不算编号 → 自动编号',
    entries: [
      { level: 2, text: '10 年经验' },
      { level: 2, text: '总结' },
    ],
    expected: true,
  },
  {
    name: '小数开头不算编号（3.5 倍增长 / 2.0 版本 / 总结）→ 自动编号',
    entries: [
      { level: 2, text: '3.5 倍增长' },
      { level: 2, text: '2.0 版本' },
      { level: 2, text: '总结' },
    ],
    expected: true,
  },
  {
    name: '两条一级里 1 条是小数（3.5 倍增长 / 部署）→ 自动编号',
    entries: [
      { level: 2, text: '3.5 倍增长' },
      { level: 2, text: '部署' },
    ],
    expected: true,
  },
  {
    name: '年份开头不算编号（2024年总结 / 2025年规划）→ 自动编号',
    entries: [
      { level: 2, text: '2024年总结' },
      { level: 2, text: '2025年规划' },
    ],
    expected: true,
  },
  {
    name: '一级全是「第X章」→ 不叠加',
    entries: [
      { level: 2, text: '第一章 概述' },
      { level: 2, text: '第二章 实现' },
    ],
    expected: false,
  },
  {
    name: '一级全是全角括号编号（（1）（2））→ 不叠加',
    entries: [
      { level: 2, text: '（1）背景' },
      { level: 2, text: '（2）方法' },
    ],
    expected: false,
  },
  {
    name: '一级全是半角括号编号（(1) (2)）→ 不叠加',
    entries: [
      { level: 2, text: '(1) 背景' },
      { level: 2, text: '(2) 方法' },
    ],
    expected: false,
  },
  {
    name: '只有 1 条一级 → 不够两条，不编号',
    entries: [{ level: 2, text: '前言' }],
    expected: false,
  },
  {
    name: '没有目录项 → 不编号',
    entries: [],
    expected: false,
  },
  {
    name: '2 条一级里 1 条自带编号（1 * 2 >= 2）→ 不叠加',
    entries: [
      { level: 2, text: '一、安装' },
      { level: 2, text: '部署' },
    ],
    expected: false,
  },
  {
    name: '3 条一级里 1 条自带编号（1 * 2 < 3）→ 自动编号',
    entries: [
      { level: 2, text: '一、安装' },
      { level: 2, text: '部署' },
      { level: 2, text: '上线' },
    ],
    expected: true,
  },
  {
    name: '全是二级（没有 level <= 2）→ 不编号',
    entries: [
      { level: 3, text: '子项一' },
      { level: 3, text: '子项二' },
      { level: 3, text: '子项三' },
    ],
    expected: false,
  },
  {
    name: '二级自带编号不影响一级判定',
    entries: [
      { level: 2, text: '前言' },
      { level: 3, text: '1. 细节' },
      { level: 2, text: '核心方法' },
      { level: 3, text: '（2）补充' },
      { level: 2, text: '总结' },
    ],
    expected: true,
  },
  {
    name: 'level 1 也算一级（两条即触发）',
    entries: [
      { level: 1, text: '前言' },
      { level: 1, text: '核心方法' },
    ],
    expected: true,
  },
  {
    name: '年份开头的标题不算自带编号（2024年总结）',
    entries: [
      { level: 2, text: '2024年总结' },
      { level: 2, text: '核心方法' },
      { level: 2, text: '总结' },
    ],
    expected: true,
  },
];

describe('shouldAutoIndex（一级目录自动编号判定）', () => {
  for (const { name, entries, expected } of AUTO_INDEX_CASES) {
    it(name, () => {
      expect(shouldAutoIndex(entries)).toBe(expected);
    });
  }
});
