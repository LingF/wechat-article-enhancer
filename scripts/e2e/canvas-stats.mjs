/**
 * 开发用：在真实 Chrome 里渲染分享图并做像素级统计（无需人眼看图）。
 * 用法：node scripts/e2e/canvas-stats.mjs [url]
 * 输出：canvas 尺寸、内容包围盒、四周留白、非背景像素占比。
 */
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const url = process.argv[2] ?? 'http://127.0.0.1:8898/share-preview.html';
const port = 9334;

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-breakpad',
    '--disable-crash-reporter',
    '--no-first-run',
    `--user-data-dir=/tmp/wae-stats-${Date.now()}`,
    `--remote-debugging-port=${port}`,
    '--enable-unsafe-extension-debugging',
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'ignore'] },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function endpoint(path, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}${path}`);
      if (res.ok) return await res.json();
    } catch {
      /* retry */
    }
    await sleep(200);
  }
  throw new Error('cdp not ready');
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 1;
    this.pending = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}, sessionId) {
    const id = this.id++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    this.ws.send(JSON.stringify(payload));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`timeout ${method}`));
        }
      }, 20000);
    });
  }
}

const connect = (wsUrl) =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.addEventListener('open', () => resolve(new Cdp(ws)));
    ws.addEventListener('error', () => reject(new Error('ws error')));
  });

const report = {};
try {
  const version = await endpoint('/json/version');
  const browser = await connect(version.webSocketDebuggerUrl);
  const created = await browser.send('Target.createTarget', { url });
  const attached = await browser.send('Target.attachToTarget', { targetId: created.targetId, flatten: true });
  const sid = attached.sessionId;
  await browser.send('Runtime.enable', {}, sid);
  await sleep(2500);

  const result = await browser.send(
    'Runtime.evaluate',
    {
      expression: `(() => {
        const canvas = window.__waeCanvas || document.querySelector('canvas');
        if (!canvas) return JSON.stringify({ error: 'no canvas' });
        const ctx = canvas.getContext('2d');
        const { width, height } = canvas;
        const data = ctx.getImageData(0, 0, width, height).data;
        // 背景现在是渐变：以每行最左 2% 处的像素为该行背景参考，只检测「内容」。
        const rowBg = new Uint8ClampedArray(height * 3);
        for (let y = 0; y < height; y += 1) {
          const i = (y * width + Math.floor(width * 0.02)) * 4;
          rowBg[y * 3] = data[i];
          rowBg[y * 3 + 1] = data[i + 1];
          rowBg[y * 3 + 2] = data[i + 2];
        }
        let minX = width, minY = height, maxX = -1, maxY = -1, painted = 0;
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const i = (y * width + x) * 4;
            const diff =
              Math.abs(data[i] - rowBg[y * 3]) +
              Math.abs(data[i + 1] - rowBg[y * 3 + 1]) +
              Math.abs(data[i + 2] - rowBg[y * 3 + 2]);
            if (diff > 12) {
              painted += 1;
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
        // 行带分布：找出垂直方向的空白带（忽略顶部 30px 色条）。
        const bandCount = 16;
        const bandHeight = Math.floor((height - 30) / bandCount);
        const bands = [];
        for (let b = 0; b < bandCount; b += 1) {
          const y0 = 30 + b * bandHeight;
          const y1 = Math.min(height, y0 + bandHeight);
          let count = 0;
          for (let y = y0; y < y1; y += 1) {
            for (let x = 0; x < width; x += 1) {
              const i = (y * width + x) * 4;
              const diff =
                Math.abs(data[i] - rowBg[y * 3]) +
                Math.abs(data[i + 1] - rowBg[y * 3 + 1]) +
                Math.abs(data[i + 2] - rowBg[y * 3 + 2]);
              if (diff > 12) count += 1;
            }
          }
          bands.push(+(count / ((y1 - y0) * width)).toFixed(3));
        }
        return JSON.stringify({
          width, height,
          bbox: { minX, minY, maxX, maxY },
          margins: { top: minY, bottom: height - 1 - maxY, left: minX, right: width - 1 - maxX },
          paintedRatio: +(painted / (width * height)).toFixed(4),
          innerHeight: maxY - minY,
          bands,
        });
      })()`,
      returnByValue: true,
    },
    sid,
  );
  report.canvas = JSON.parse(result.result.value);
} catch (error) {
  report.error = error.message;
} finally {
  chrome.kill('SIGKILL');
}

console.log(JSON.stringify(report, null, 2));