/**
 * 用 CDP 在真实 Chrome 里加载扩展并验证注入（Chrome 137+ 已禁用 --load-extension）。
 * 用法：node scripts/e2e/cdp-verify.mjs [url] [screenshotPath]
 * 前提：已执行 scripts/e2e/build-e2e-dist.mjs 生成本地域名版产物。
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const extensionPath = join(root, '.e2e-dist');
const url = process.argv[2] ?? 'http://127.0.0.1:8898/mock';
const shotPath = process.argv[3] ?? '/tmp/wae-e2e/panel.png';
const port = 9333;

mkdirSync(dirname(shotPath), { recursive: true });

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-breakpad',
    '--disable-crash-reporter',
    '--no-first-run',
    '--no-default-browser-check',
    `--user-data-dir=/tmp/wae-cdp-profile-${Date.now()}`,
    `--remote-debugging-port=${port}`,
    '--enable-unsafe-extension-debugging',
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'ignore'] },
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForJson(path, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}${path}`);
      if (response.ok) return await response.json();
    } catch {
      /* retry */
    }
    await sleep(200);
  }
  throw new Error(`CDP endpoint not ready: ${path}`);
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(`${message.error.message} (${message.error.code})`));
        else resolve(message.result);
      }
    });
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    this.ws.send(JSON.stringify(payload));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP timeout: ${method}`));
        }
      }, 20000);
    });
  }
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.addEventListener('open', () => resolve(new Cdp(ws)));
    ws.addEventListener('error', (event) => reject(new Error(`ws error: ${event.message ?? ''}`)));
  });
}

const report = { steps: [], ok: false };

try {
  const version = await waitForJson('/json/version');
  report.steps.push(`chrome ${version.Browser}`);

  const browser = await connect(version.webSocketDebuggerUrl);

  let extensionId = null;
  try {
    const loaded = await browser.send('Extensions.loadUnpacked', { path: extensionPath });
    extensionId = loaded.id;
    report.steps.push(`extension loaded: ${extensionId}`);
  } catch (error) {
    report.steps.push(`Extensions.loadUnpacked failed: ${error.message}`);
  }

  const created = await browser.send('Target.createTarget', { url });
  const attached = await browser.send('Target.attachToTarget', { targetId: created.targetId, flatten: true });
  const sessionId = attached.sessionId;
  await browser.send('Runtime.enable', {}, sessionId);
  await browser.send('Page.enable', {}, sessionId);

  // 等页面加载与内容脚本注入（content 等待正文最多 5s）。
  await sleep(6000);

  const probe = await browser.send(
    'Runtime.evaluate',
    {
      expression: `(() => {
        const host = document.querySelector('[data-wae-root]');
        const sr = host ? host.shadowRoot : null;
        const items = sr ? Array.from(sr.querySelectorAll('.wae-toc-item')).map((n) => n.textContent) : [];
        const title = sr ? sr.querySelector('.wae-head-title')?.textContent ?? '' : '';
        const buttons = sr ? Array.from(sr.querySelectorAll('.wae-act')).map((b) => b.textContent.trim()) : [];
        const hasDock = sr ? Boolean(sr.querySelector('.wae-dock')) : false;
        const hasPanel = sr ? Boolean(sr.querySelector('.wae-panel')) : false;
        const iconCount = sr ? sr.querySelectorAll('.wae-act svg').length : 0;
        return JSON.stringify({ hasHost: Boolean(host), title, items, buttons, hasDock, hasPanel, iconCount });
      })()`,
      returnByValue: true,
    },
    sessionId,
  );

  report.probe = JSON.parse(probe.result.value);
  report.steps.push(`probe: host=${report.probe.hasHost} items=${report.probe.items.length}`);

  const shot = await browser.send('Page.captureScreenshot', { format: 'png' }, sessionId);
  writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
  report.steps.push(`screenshot: ${shotPath}`);

  // 新契约：所有能拿到正文的文章都应出现入口（有章节=面板，无章节=悬浮条）。
  report.ok = report.probe.hasHost;
} catch (error) {
  report.error = error.message;
} finally {
  chrome.kill('SIGKILL');
}

console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);