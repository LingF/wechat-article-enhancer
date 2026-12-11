import { spawn } from 'node:child_process';
const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = 9339;
const url = process.argv[2] ?? 'http://127.0.0.1:8898/share-preview.html';
const chrome = spawn(CHROME, ['--headless=new','--no-sandbox','--disable-gpu','--disable-breakpad','--disable-crash-reporter','--no-first-run',
  `--user-data-dir=/tmp/wae-cons-${Date.now()}`, `--remote-debugging-port=${port}`, '--window-size=1280,1400', 'about:blank'], { stdio: ['ignore','ignore','ignore'] });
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
      resolve({ send(method, params = {}, sid) { const i = id++; const payload = { id: i, method, params }; if (sid) payload.sessionId = sid; ws.send(JSON.stringify(payload)); return new Promise((res, rej) => { pending.set(i, { resolve: res, reject: rej }); setTimeout(() => { if (pending.has(i)) { pending.delete(i); rej(new Error('timeout ' + method)); } }, 40000); }); } });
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
  await sleep(4000);
  const expr = `(() => {
    const imgs = Array.from(document.querySelectorAll('img'));
    const animated = imgs[0], still = imgs[1];
    if (!animated || !still || !still.complete || !animated.complete) {
      return JSON.stringify({ error: 'images not ready', count: imgs.length, stillComplete: still && still.complete });
    }
    const W = 540, H = 720;
    const grab = (img) => {
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0, W, H);
      return ctx.getImageData(0, 0, W, H).data;
    };
    const A = grab(animated), B = grab(still);
    let diff = 0, max = 0;
    for (let i = 0; i < A.length; i += 4) {
      const d = Math.abs(A[i]-B[i]) + Math.abs(A[i+1]-B[i+1]) + Math.abs(A[i+2]-B[i+2]);
      if (d > 24) diff += 1;
      if (d > max) max = d;
    }
    // 行投影相关性：验证没有整体错位（错位会让相关系数显著下降）。
    const profile = (data) => {
      const rows = new Float64Array(H);
      for (let y = 0; y < H; y += 1) {
        let count = 0;
        for (let x = 0; x < W; x += 1) {
          const i = (y * W + x) * 4;
          const d = Math.abs(data[i] - 251) + Math.abs(data[i+1] - 248) + Math.abs(data[i+2] - 243);
          if (d > 40) count += 1;
        }
        rows[y] = count;
      }
      return rows;
    };
    const pa = profile(A), pb = profile(B);
    const mean = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;
    const ma = mean(pa), mb = mean(pb);
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < H; i += 1) { num += (pa[i]-ma)*(pb[i]-mb); da += (pa[i]-ma)**2; db += (pb[i]-mb)**2; }
    const corr = da > 0 && db > 0 ? num / Math.sqrt(da*db) : 0;
    return JSON.stringify({ diffRatio: +(diff / (A.length / 4)).toFixed(4), rowProfileCorrelation: +corr.toFixed(4), maxChannelSum: max });
  })()`;
  const r = await b.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sid);
  out.result = JSON.parse(r.result.value);
} catch (e) { out.error = e.message; } finally { chrome.kill('SIGKILL'); }
console.log(JSON.stringify(out, null, 2));
