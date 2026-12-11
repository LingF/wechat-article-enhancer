/**
 * e2e 用 HTTP 服务器（不需要证书）：假公众号页 + 分享图预览页。
 * 用法：node scripts/e2e/http-server.mjs [port]
 */
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pickPage } from './pages.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const port = Number(process.argv[2] ?? 8898);

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`);

  if (
    url.pathname === '/share-preview.html' ||
    url.pathname === '/share-preview.js' ||
    url.pathname === '/harness.html' ||
    url.pathname === '/content.js'
  ) {
    try {
      const file = readFileSync(join(root, '.e2e-dist', url.pathname.replace(/^\//, '')));
      const type = url.pathname.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8';
      response.writeHead(200, { 'Content-Type': type });
      response.end(file);
      return;
    } catch {
      response.writeHead(404, { 'Content-Type': 'text/plain' });
      response.end('run build-e2e-dist.mjs first');
      return;
    }
  }

  // 真实文章样本（WAE_REAL_DIR 指向抓取目录），用于验证真实页面的章节提取。
  if (url.pathname.startsWith('/real/') && process.env.WAE_REAL_DIR) {
    const id = url.pathname.slice('/real/'.length).replace(/[^A-Za-z0-9_-]/g, '');
    const file = join(process.env.WAE_REAL_DIR, `${id}.html`);
    if (existsSync(file)) {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(readFileSync(file));
      return;
    }
  }

  // 图集夹具：按编号返回一张带数字的 SVG 占位图。
  if (url.pathname.startsWith('/img/')) {
    const id = url.pathname.slice('/img/'.length).replace(/[^0-9A-Za-z_-]/g, '');
    const hue = (Number(id) * 47) % 360;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">
      <rect width="800" height="600" fill="hsl(${hue} 70% 88%)"/>
      <rect x="40" y="40" width="720" height="520" fill="none" stroke="hsl(${hue} 60% 55%)" stroke-width="6" rx="16"/>
      <text x="400" y="330" font-size="160" text-anchor="middle" fill="hsl(${hue} 60% 35%)" font-family="sans-serif">${id}</text>
    </svg>`;
    response.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8' });
    response.end(svg);
    return;
  }

  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(pickPage(url.pathname));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`e2e http server on http://127.0.0.1:${port}/mock`);
});