/**
 * 开发用：分析公众号文章正文里的「视觉块」，辅助设计章节识别规则。
 * 用法：node scripts/dev/inspect-blocks.mjs <article.html> [more.html...]
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

function readStyleValue(style, prop) {
  return style?.getPropertyValue(prop)?.trim() ?? '';
}

function summarize(el) {
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const style = el.style ?? {};
  const nodes = [el, ...el.querySelectorAll('*')];
  let maxFont = 0;
  let weight = 0;
  let bg = '';
  let color = '';
  for (const node of nodes) {
    const s = node.style;
    if (!s) continue;
    const font = Number.parseFloat(s.getPropertyValue('font-size'));
    if (Number.isFinite(font) && font > maxFont) maxFont = font;
    const w = Number.parseInt(s.getPropertyValue('font-weight'), 10);
    if (Number.isFinite(w) && w > weight) weight = w;
    const nodeBg = s.getPropertyValue('background-color') || s.getPropertyValue('background');
    if (nodeBg && /rgb|#/.test(nodeBg) && !bg) bg = nodeBg;
    const nodeColor = s.getPropertyValue('color');
    if (nodeColor && !color) color = nodeColor;
  }
  return {
    tag: el.tagName.toLowerCase(),
    text: text.length > 46 ? `${text.slice(0, 46)}…` : text,
    fontSize: maxFont || '',
    fontWeight: weight || '',
    color,
    background: bg,
    marginTop: readStyleValue(style, 'margin-top'),
    marginBottom: readStyleValue(style, 'margin-bottom'),
    role: el.getAttribute('data-role') ?? el.querySelector('[data-role]')?.getAttribute('data-role') ?? '',
    hasStrong: Boolean(el.querySelector('strong, b')),
    strongFills: (() => {
      const strong = el.querySelector('strong, b');
      if (!strong) return false;
      return (strong.textContent ?? '').replace(/\s+/g, ' ').trim() === text;
    })(),
    children: el.children.length,
  };
}

for (const file of process.argv.slice(2)) {
  const dom = new JSDOM(readFileSync(file, 'utf8'));
  const doc = dom.window.document;
  const root = doc.querySelector('#js_content');
  if (!root) {
    console.log(`${file}: no #js_content`);
    continue;
  }
  const title = doc.querySelector('#activity-name')?.textContent?.trim() ?? '(no title)';
  const blocks = [...root.querySelectorAll('p,section,div,h1,h2,h3,h4,h5,h6,li,blockquote')]
    .map(summarize)
    .filter(Boolean)
    .filter((b) => b.text.length >= 2 && b.text.length <= 46);

  const withSignal = blocks.filter(
    (b) =>
      b.tag.startsWith('h') ||
      b.role === 'title' ||
      b.hasStrong ||
      b.fontSize ||
      /rgb|#/.test(b.background || '') ||
      Number.parseInt(b.fontWeight, 10) >= 600,
  );

  console.log(`\n=== ${file}\n标题：${title}\n候选块 ${blocks.length}，有视觉信号 ${withSignal.length}`);
  for (const b of withSignal.slice(0, 40)) {
    console.log(
      `[${b.tag}${b.role ? ` role=${b.role}` : ''}] ${b.text}\n    font=${b.fontSize || '-'} weight=${b.fontWeight || '-'} color=${b.color || '-'} bg=${b.background || '-'} mt=${b.marginTop || '-'} mb=${b.marginBottom || '-'} strong=${b.hasStrong ? (b.strongFills ? 'full' : 'partial') : 'no'} kids=${b.children}`,
    );
  }
}