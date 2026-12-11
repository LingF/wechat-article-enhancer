import { describe, expect, it } from 'vitest';

import { extractArticleImages } from '@/content/extract-images';

/** 用真实 DOM 结构做输入：提取器只读 DOM，不依赖任何额外状态。 */
function makeRoot(html: string): HTMLElement {
  const root = document.createElement('div');
  root.className = 'rich_media_content';
  root.innerHTML = html;
  return root;
}

/** jsdom 不实现图片解码，naturalWidth / naturalHeight 恒为 0；按需伪造。 */
function defineNaturalSize(img: HTMLImageElement, width: number, height: number): void {
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: width });
  Object.defineProperty(img, 'naturalHeight', { configurable: true, value: height });
}

const SRC = 'https://mmbiz.qpic.cn';

describe('extractArticleImages：取图', () => {
  it('data-src 优先于 src，缺省或为空时回落到 src，alt 去首尾空白', () => {
    const root = makeRoot(`
      <section>
        <p>
          <img data-src="${SRC}/lazy.png" src="${SRC}/placeholder.png" data-w="800" data-h="600" alt=" 图一 ">
        </p>
        <img src="${SRC}/plain.png" data-w="800" data-h="600">
        <img src="${SRC}/empty-data-src.png" data-src="" data-w="800" data-h="600" alt="">
      </section>
    `);

    expect(extractArticleImages(root)).toEqual([
      { src: `${SRC}/lazy.png`, alt: '图一' },
      { src: `${SRC}/plain.png`, alt: '' },
      { src: `${SRC}/empty-data-src.png`, alt: '' },
    ]);
  });

  it('只保留 http(s) 绝对地址，data:/相对路径/协议相对地址都被过滤', () => {
    const root = makeRoot(`
      <img src="data:image/png;base64,AAAA" data-w="800" data-h="600">
      <img src="/static/relative.png" data-w="800" data-h="600">
      <img src="./relative.png" data-w="800" data-h="600">
      <img src="//cdn.example.com/protocol-relative.png" data-w="800" data-h="600">
      <img src="javascript:alert(1)" data-w="800" data-h="600">
      <img src="https://mmbiz.qpic.cn/kept.png" data-w="800" data-h="600">
    `);

    expect(extractArticleImages(root).map((image) => image.src)).toEqual([`${SRC}/kept.png`]);
  });

  it('跳过没有 img 的容器，返回空数组', () => {
    expect(extractArticleImages(makeRoot(''))).toEqual([]);
    expect(extractArticleImages(makeRoot('<p>这里只有文字。</p><video src="x.mp4"></video>'))).toEqual(
      [],
    );
  });

  it('按 URL 去重，保留首次出现的顺序与 alt', () => {
    const root = makeRoot(`
      <img src="${SRC}/a.png" data-w="800" data-h="600" alt="第一张">
      <img src="${SRC}/b.png" data-w="800" data-h="600">
      <img src="${SRC}/a.png" data-w="800" data-h="600" alt="重复的 a">
    `);

    expect(extractArticleImages(root)).toEqual([
      { src: `${SRC}/a.png`, alt: '第一张' },
      { src: `${SRC}/b.png`, alt: '' },
    ]);
  });

  it('只读 DOM：提取前后根节点标记不变', () => {
    const root = makeRoot(`<img data-src="${SRC}/a.png" src="${SRC}/placeholder.png" data-w="800">`);
    const before = root.innerHTML;

    extractArticleImages(root);

    expect(root.innerHTML).toBe(before);
  });
});

describe('extractArticleImages：装饰图过滤', () => {
  it.each(['avatar', 'emoji', 'icon', 'qrcode', 'qr_code', 'profile', 'logo', 'badge', 'gif_bg'])(
    '跳过 class 命中 %s 的图片',
    (token) => {
      const root = makeRoot(
        `<img class="rich_media_${token}" src="${SRC}/${token}.png" data-w="800" data-h="600">`,
      );

      expect(extractArticleImages(root)).toEqual([]);
    },
  );

  it('class 匹配不区分大小写，正文图不受影响', () => {
    const root = makeRoot(`
      <img class="ARTICLE-AVATAR" src="${SRC}/upper-avatar.png" data-w="800" data-h="600">
      <img class="rich_media_content_img" src="${SRC}/body.png" data-w="800" data-h="600">
    `);

    expect(extractArticleImages(root).map((image) => image.src)).toEqual([`${SRC}/body.png`]);
  });

  it.each(['avatar', 'qrcode', 'Avatar'])('跳过 data-type=%s 的图片', (type) => {
    const root = makeRoot(
      `<img data-type="${type}" src="${SRC}/${type}.png" data-w="800" data-h="600">`,
    );

    expect(extractArticleImages(root)).toEqual([]);
  });

  it('跳过微信表情（wx_fmt=emoticon），普通表情尺寸图保留', () => {
    const root = makeRoot(`
      <img src="https://res.wx.qq.com/wechat/emoji?wx_fmt=emoticon&from=appmsg" data-w="800" data-h="600">
      <img src="https://res.wx.qq.com/wechat/photo?wx_fmt=png" data-w="800" data-h="600">
    `);

    expect(extractArticleImages(root).map((image) => image.src)).toEqual([
      'https://res.wx.qq.com/wechat/photo?wx_fmt=png',
    ]);
  });
});

describe('extractArticleImages：尺寸过滤', () => {
  it('按 data-w / data-h 过滤小图，等于阈值时保留', () => {
    const root = makeRoot(`
      <img src="${SRC}/narrow.png" data-w="120" data-h="600">
      <img src="${SRC}/short.png" data-w="800" data-h="100">
      <img src="${SRC}/body.png" data-w="800" data-h="600">
      <img src="${SRC}/boundary.png" data-w="180" data-h="120">
    `);

    expect(extractArticleImages(root).map((image) => image.src)).toEqual([
      `${SRC}/body.png`,
      `${SRC}/boundary.png`,
    ]);
  });

  it('没有 data 尺寸时回落到 naturalWidth / naturalHeight，未知尺寸不误杀', () => {
    const root = makeRoot(`
      <img src="${SRC}/unknown.png">
      <img src="${SRC}/natural-narrow.png">
      <img src="${SRC}/natural-body.png">
    `);
    const [unknown, narrow, body] = Array.from(root.querySelectorAll('img'));
    defineNaturalSize(unknown, 0, 0);
    defineNaturalSize(narrow, 100, 600);
    defineNaturalSize(body, 800, 600);

    expect(extractArticleImages(root).map((image) => image.src)).toEqual([
      `${SRC}/unknown.png`,
      `${SRC}/natural-body.png`,
    ]);
  });

  it('data 尺寸优先于 natural 尺寸', () => {
    const root = makeRoot(`
      <img src="${SRC}/data-small.png" data-w="120" data-h="600">
      <img src="${SRC}/data-big.png" data-w="800" data-h="600">
    `);
    const [small, big] = Array.from(root.querySelectorAll('img'));
    defineNaturalSize(small, 800, 600);
    defineNaturalSize(big, 100, 100);

    expect(extractArticleImages(root).map((image) => image.src)).toEqual([`${SRC}/data-big.png`]);
  });
});