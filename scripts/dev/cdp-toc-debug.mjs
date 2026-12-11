/**
 * 开发用：在真实 Chrome 里检查正文块的 computed 样式，定位章节识别偏差。
 * 用法：node scripts/dev/cdp-toc-debug.mjs <url>
 */
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const url = process.argv[2];
if (!url) {
  console.error('usage: node scripts/dev/cdp-toc-debug.mjs <url>');
  process.exit(1);
}
const port = 9335;

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-breakpad',
    '--disable-crash-reporter',
    '--no-first-run',
    `--user-data-dir=/tmp/wae-debug-${Date.now()}`,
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

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.addEventListener('open', () => {
      const pending = new Map();
      let id = 1;
      ws.addEventListener('message', (event) => {
        const msg = JSON.parse(event.data);
        if (msg.id && pending.has(msg.id)) {
          const { resolve: res, reject: rej } = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message));
          else res(msg.result);
        }
      });
      resolve({
        ws,
        send(method, params = {}, sessionId) {
          const current = id++;
          const payload = { id: current, method, params };
          if (sessionId) payload.sessionId = sessionId;
          ws.send(JSON.stringify(payload));
          return new Promise((res, rej) => {
            pending.set(current, { resolve: res, reject: rej });
            setTimeout(() => {
              if (pending.has(current)) {
                pending.delete(current);
                rej(new Error(`timeout ${method}`));
              }
            }, 20000);
          });
        },
      });
    });
    ws.addEventListener('error', () => reject(new Error('ws error')));
  });
}

const report = { url };
try {
  const version = await endpoint('/json/version');
  const browser = await connect(version.webSocketDebuggerUrl);
  const created = await browser.send('Target.createTarget', { url });
  const attached = await browser.send('Target.attachToTarget', { targetId: created.targetId, flatten: true });
  const sid = attached.sessionId;
  await browser.send('Runtime.enable', {}, sid);
  await sleep(5000);

  const result = await browser.send(
    'Runtime.evaluate',
    {
      expression: `(() => {
        const root = document.querySelector('#js_content');
        if (!root) return JSON.stringify({ error: 'no #js_content' });
        const roleTitles = root.querySelectorAll('[data-role="title"]').length;
        const samples = [];
        for (const el of Array.from(root.querySelectorAll('section,div,p,h1,h2,h3,h4,h5,h6'))) {
          const text = (el.textContent || '').replace(/\\s+/g, ' ').trim();
          if (!text || text.length > 60) continue;
          const cs = getComputedStyle(el);
          const fs = Number.parseFloat(cs.fontSize) || 0;
          const fw = Number.parseInt(cs.fontWeight, 10) || 0;
          const bg = cs.backgroundColor || '';
          const hasBg = bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'rgb(255, 255, 255)';
          if (fs >= 18 || hasBg || fw >= 600 || el.getAttribute('data-role') === 'title') {
            samples.push({
              tag: el.tagName.toLowerCase(),
              text: text.slice(0, 26),
              fs, fw, bg,
              role: el.getAttribute('data-role') || '',
              cls: (el.className || '').toString().slice(0, 40),
              parentCls: (el.parentElement && el.parentElement.className || '').toString().slice(0, 40),
            });
          }
        }
        return JSON.stringify({ roleTitles, blockCount: root.querySelectorAll('*').length, samples: samples.slice(0, 30) });
      })()`,
      returnByValue: true,
    },
    sid,
  );
  report.result = JSON.parse(result.result.value);
} catch (error) {
  report.error = error.message;
} finally {
  chrome.kill('SIGKILL');
}

console.log(JSON.stringify(report, null, 2));