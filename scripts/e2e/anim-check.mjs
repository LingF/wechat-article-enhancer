import { spawn } from 'node:child_process';
import { join } from 'node:path';
const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const url = process.argv[2];
const root = process.argv[3];
const port = 9338;
const chrome = spawn(CHROME, ['--headless=new','--no-sandbox','--disable-gpu','--disable-breakpad','--disable-crash-reporter','--no-first-run',
  `--user-data-dir=/tmp/wae-anim-${Date.now()}`, `--remote-debugging-port=${port}`, 'about:blank'], { stdio: ['ignore','ignore','ignore'] });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function ep(path, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { try { const r = await fetch(`http://127.0.0.1:${port}${path}`); if (r.ok) return await r.json(); } catch {} await sleep(200); }
  throw new Error('cdp not ready');
}
function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.addEventListener('open', () => {
      const pending = new Map(); let id = 1;
      ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } });
      resolve({ send(method, params = {}, sid) { const i = id++; const payload = { id: i, method, params }; if (sid) payload.sessionId = sid; ws.send(JSON.stringify(payload)); return new Promise((res, rej) => { pending.set(i, { resolve: res, reject: rej }); setTimeout(() => { if (pending.has(i)) { pending.delete(i); rej(new Error('timeout ' + method)); } }, 30000); }); } });
    });
    ws.addEventListener('error', () => reject(new Error('ws error')));
  });
}
const out = {};
try {
  const v = await ep('/json/version');
  const b = await connect(v.webSocketDebuggerUrl);
  const t = await b.send('Target.createTarget', { url });
  const a = await b.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
  const sid = a.sessionId;
  await b.send('Runtime.enable', {}, sid);
  await sleep(2500);
  const expr = `(async () => {
    // 页面在 img load 后自行采集了「首帧 vs 260ms 后」的差异。
    const sampled = window.__waeAnim;
    if (sampled && sampled.ready) {
      return JSON.stringify({ mode: 'sampled', diffRatio: sampled.diffRatio, natural: '1080x1440' });
    }
    const img = document.querySelectorAll('img')[0];
    if (!img || !img.complete) return JSON.stringify({ error: 'img not ready' });
    const W = 320, H = Math.round(320 * img.naturalHeight / img.naturalWidth);
    const grab = () => {
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0, W, H);
      return ctx.getImageData(0, 0, W, H).data;
    };
    const a = grab();
    await new Promise(r => setTimeout(r, 1400));
    const b2 = grab();
    let diff = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (Math.abs(a[i]-b2[i]) + Math.abs(a[i+1]-b2[i+1]) + Math.abs(a[i+2]-b2[i+2]) > 12) diff += 1;
    }
    return JSON.stringify({
      natural: img.naturalWidth + 'x' + img.naturalHeight,
      diffRatio: +(diff / (a.length / 4)).toFixed(4),
      isSvg: (img.currentSrc || '').startsWith('blob:') || (img.currentSrc || '').startsWith('data:image/svg'),
    });
  })()`;
  const r = await b.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sid);
  out.result = JSON.parse(r.result.value);
} catch (e) { out.error = e.message; } finally { chrome.kill('SIGKILL'); }
console.log(JSON.stringify(out, null, 2));
