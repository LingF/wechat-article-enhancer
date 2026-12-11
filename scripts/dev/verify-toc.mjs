/**
 * 开发用：用真实文章 HTML 验证章节提取结果。
 * 依赖先构建：
 *   npx esbuild src/content/toc.ts --bundle --format=esm --platform=node --outfile=.scratch/toc.mjs
 * 用法：
 *   WAE_TOC_MODULE=.scratch/toc.mjs node scripts/dev/verify-toc.mjs article1.html article2.html
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const modulePath = process.env.WAE_TOC_MODULE ?? '.scratch/toc.mjs';
const moduleUrl = pathToFileURL(modulePath).href;
const { extractToc } = await import(moduleUrl);

for (const file of process.argv.slice(2)) {
  const dom = new JSDOM(readFileSync(file, 'utf8'));
  const doc = dom.window.document;
  const root = doc.querySelector('#js_content');
  const title = doc.querySelector('#activity-name')?.textContent?.trim() ?? '(no title)';
  if (!root) {
    console.log(`\n=== ${file}\nno #js_content`);
    continue;
  }
  const entries = extractToc(root);
  console.log(`\n=== ${file}\n标题：${title}\n章节 ${entries.length} 条：`);
  for (const entry of entries) console.log(`  L${entry.level}  ${entry.text}`);
}