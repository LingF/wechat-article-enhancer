/**
 * HTTPS 版假公众号服务器（可选，用于域名映射验证）。
 * 用法：node scripts/e2e/mock-server.mjs <certDir> [port]
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { join } from 'node:path';
import { pickPage } from './pages.mjs';

const certDir = process.argv[2] ?? '/tmp';
const port = Number(process.argv[3] ?? 8899);

const server = createServer(
  { key: readFileSync(join(certDir, 'key.pem')), cert: readFileSync(join(certDir, 'cert.pem')) },
  (request, response) => {
    const url = new URL(request.url ?? '/', 'https://mp.weixin.qq.com');
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(pickPage(url.pathname));
  },
);

server.listen(port, '127.0.0.1', () => {
  console.log(`mock wechat server on https://127.0.0.1:${port}`);
});