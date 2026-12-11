/**
 * 交互级 e2e：在真实 Chrome 里跑「分享 → 左滑入图片 → 复制/下载 → 放大/缩回 → 返回目录」。
 * 用法：node scripts/e2e/cdp-interaction.mjs [url] [screenshotDir]
 * 前提：node scripts/e2e/build-e2e-dist.mjs 已生成 .e2e-dist（含 harness.html）。
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const url = process.argv[2] ?? 'http://127.0.0.1:8898/harness.html';
const shotDir = process.argv[3] ?? '/tmp/wae-e2e';
const port = 9337;

mkdirSync(shotDir, { recursive: true });

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-breakpad',
    '--disable-crash-reporter',
    '--no-first-run',
    `--user-data-dir=/tmp/wae-inter-${Date.now()}`,
    `--remote-debugging-port=${port}`,
    '--window-size=1280,1000',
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
          const entry = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) entry.reject(new Error(msg.error.message));
          else entry.resolve(msg.result);
        }
      });
      resolve({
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
            }, 30000);
          });
        },
      });
    });
    ws.addEventListener('error', () => reject(new Error('ws error')));
  });
}

const report = { url, steps: [], ok: false };

const evaluate = async (browser, sid, expression) => {
  const result = await browser.send(
    'Runtime.evaluate',
    { expression, returnByValue: true, awaitPromise: true },
    sid,
  );
  if (result.exceptionDetails) {
    const detail = result.exceptionDetails;
    const description = detail.exception?.description ?? detail.text ?? 'eval failed';
    throw new Error(`eval failed: ${description}`);
  }
  return result.result.value;
};

const shot = async (browser, sid, name) => {
  const png = await browser.send('Page.captureScreenshot', { format: 'png' }, sid);
  const target = join(shotDir, name);
  writeFileSync(target, Buffer.from(png.data, 'base64'));
  report.steps.push(`screenshot ${target}`);
};

try {
  const version = await endpoint('/json/version');
  const browser = await connect(version.webSocketDebuggerUrl);
  const created = await browser.send('Target.createTarget', { url });
  const attached = await browser.send('Target.attachToTarget', {
    targetId: created.targetId,
    flatten: true,
  });
  const sid = attached.sessionId;
  await browser.send('Runtime.enable', {}, sid);
  await browser.send('Page.enable', {}, sid);
  await sleep(2500);

  /* 1. 初始态：目录面板 + 头部唯一分享按钮 */
  const initial = JSON.parse(
    await evaluate(
      browser,
      sid,
      `(() => {
        const sr = document.querySelector('[data-wae-root]').shadowRoot;
        const shareBtn = sr.querySelector('.wae-share-btn');
        const label = shareBtn ? shareBtn.querySelector('span').textContent : '';
        const svg = shareBtn ? shareBtn.querySelectorAll('svg').length : 0;
        return JSON.stringify({
          hasPanel: !!sr.querySelector('.wae-panel'),
          tocItems: sr.querySelectorAll('.wae-toc-item').length,
          headTitle: sr.querySelector('.wae-head-title')?.textContent ?? '',
          shareLabel: label,
          shareIcons: svg,
          toggleNextToShare: (() => {
            const t = sr.querySelector('.wae-toggle');
            return !!(t && shareBtn && t.previousElementSibling === shareBtn);
          })(),
          imageVisible: sr.querySelector('.wae-stage')?.classList.contains('wae-visible') ?? false,
        });
      })()`,
    ),
  );
  report.initial = initial;
  await shot(browser, sid, 'interaction-1-toc.png');

  /* 2. 点击分享：生成 → 左滑入图片视图 */
  await evaluate(
    browser,
    sid,
    `document.querySelector('[data-wae-root]').shadowRoot.querySelector('.wae-share-btn').click(); true`,
  );
  await sleep(1200);
  const afterShare = JSON.parse(
    await evaluate(
      browser,
      sid,
      `(() => {
        const sr = document.querySelector('[data-wae-root]').shadowRoot;
        const iv = sr.querySelector('.wae-stage');
        const img = sr.querySelector('.wae-frame img');
        return JSON.stringify({
          imageMode: sr.querySelector('.wae-panel').classList.contains('wae-image-mode'),
          slideVisible: iv.classList.contains('wae-visible'),
          transform: getComputedStyle(iv).transform,
          hasSrc: !!img.getAttribute('src'),
          imgSize: img.naturalWidth + 'x' + img.naturalHeight,
          backVisible: getComputedStyle(sr.querySelector('.wae-back')).display !== 'none',
          regenerateLabel: sr.querySelector('.wae-regenerate')?.textContent?.trim() ?? '',
          browseHidden: (() => { const el = sr.querySelector('.wae-browse-actions'); return !el || getComputedStyle(el).display === 'none'; })(),
          actions: Array.from(sr.querySelectorAll('.wae-image-actions .wae-icon-btn')).map((b) => b.textContent.trim()),
        });
      })()`,
    ),
  );
  report.afterShare = afterShare;
  await shot(browser, sid, 'interaction-2-image.png');

  /* 2.5 点「重写」：应以 force 重新生成并换一张海报 */
  await evaluate(
    browser,
    sid,
    `document.querySelector('[data-wae-root]').shadowRoot.querySelector('.wae-regenerate').click(); true`,
  );
  await sleep(1500);
  const afterRegenerate = JSON.parse(
    await evaluate(
      browser,
      sid,
      `(() => {
        const calls = (window.__waeCalls || []).filter((c) => c.type === 'WAE_GENERATE_SUMMARY');
        const sr = document.querySelector('[data-wae-root]').shadowRoot;
        return JSON.stringify({
          calls: calls.length,
          lastForce: calls.length ? calls[calls.length - 1].force : null,
          label: sr.querySelector('.wae-regenerate').textContent.trim(),
          hasSrc: Boolean(sr.querySelector('.wae-frame img').getAttribute('src')),
        });
      })()`,
    ),
  );
  report.afterRegenerate = afterRegenerate;

  /* 3. 点图片放大 */
  await evaluate(
    browser,
    sid,
    `document.querySelector('[data-wae-root]').shadowRoot.querySelector('.wae-frame').click(); true`,
  );
  await sleep(600);
  const afterZoom = JSON.parse(
    await evaluate(
      browser,
      sid,
      `(() => {
        const sr = document.querySelector('[data-wae-root]').shadowRoot;
        const z = sr.querySelector('.wae-zoom');
        const img = sr.querySelector('.wae-zoom-img');
        const r = img ? img.getBoundingClientRect() : null;
        return JSON.stringify({
          hasZoom: !!z,
          visible: z ? z.classList.contains('wae-visible') : false,
          rect: r ? { w: Math.round(r.width), h: Math.round(r.height) } : null,
          aspect: r ? +(r.width / r.height).toFixed(3) : null,
        });
      })()`,
    ),
  );
  report.afterZoom = afterZoom;
  await shot(browser, sid, 'interaction-3-zoom.png');

  /* 4. 关闭放大 → 缩回原位 */
  await evaluate(
    browser,
    sid,
    `document.querySelector('[data-wae-root]').shadowRoot.querySelector('.wae-zoom').click(); true`,
  );
  await sleep(700);
  const afterZoomClose = JSON.parse(
    await evaluate(
      browser,
      sid,
      `(() => {
        const sr = document.querySelector('[data-wae-root]').shadowRoot;
        return JSON.stringify({ zoomGone: !sr.querySelector('.wae-zoom') });
      })()`,
    ),
  );
  report.afterZoomClose = afterZoomClose;

  /* 5. 返回按钮 → 回到目录 */
  await evaluate(
    browser,
    sid,
    `document.querySelector('[data-wae-root]').shadowRoot.querySelector('.wae-back').click(); true`,
  );
  await sleep(700);
  const afterBack = JSON.parse(
    await evaluate(
      browser,
      sid,
      `(() => {
        const sr = document.querySelector('[data-wae-root]').shadowRoot;
        return JSON.stringify({
          imageMode: sr.querySelector('.wae-panel').classList.contains('wae-image-mode'),
          headTitleVisible: getComputedStyle(sr.querySelector('.wae-head-title')).display !== 'none',
          tocOpacity: getComputedStyle(sr.querySelector('.wae-toc')).opacity,
          shareVisible: getComputedStyle(sr.querySelector('.wae-share-btn')).display !== 'none',
        });
      })()`,
    ),
  );
  report.afterBack = afterBack;
  await shot(browser, sid, 'interaction-4-back.png');

  /* 6. 收起后分享按钮仍可用 */
  await evaluate(
    browser,
    sid,
    `document.querySelector('[data-wae-root]').shadowRoot.querySelector('.wae-toggle').click(); true`,
  );
  await sleep(300);
  const collapsed = JSON.parse(
    await evaluate(
      browser,
      sid,
      `(() => {
        const sr = document.querySelector('[data-wae-root]').shadowRoot;
        const shareBtn = sr.querySelector('.wae-share-btn');
        const r = shareBtn.getBoundingClientRect();
        return JSON.stringify({
          collapsed: sr.querySelector('.wae-panel').classList.contains('wae-collapsed'),
          shareVisible: getComputedStyle(shareBtn).display !== 'none',
          shareClickable: r.width > 0 && r.height > 0,
        });
      })()`,
    ),
  );
  report.collapsed = collapsed;
  await shot(browser, sid, 'interaction-5-collapsed.png');

  /* 7. 图集：图集按钮 → 2 列网格 → 放大 → 左右切换 → ESC 关闭 */
  await evaluate(
    browser,
    sid,
    `document.querySelector('[data-wae-root]').shadowRoot.querySelector('.wae-gallery-btn').click(); true`,
  );
  await sleep(900);
  const galleryView = JSON.parse(
    await evaluate(
      browser,
      sid,
      `(() => {
        const sr = document.querySelector('[data-wae-root]').shadowRoot;
        const items = Array.from(sr.querySelectorAll('.wae-gallery-item'));
        const grid = sr.querySelector('.wae-gallery');
        const style = getComputedStyle(grid);
        const firstImg = items[0] ? items[0].querySelector('img') : null;
        return JSON.stringify({
          view: sr.querySelector('.wae-panel').dataset.view,
          items: items.length,
          columns: style.gridTemplateColumns.split(' ').length,
          objectFit: firstImg ? getComputedStyle(firstImg).objectFit : '',
          box: items[0] ? (() => { const r = items[0].getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })() : null,
          stage: (() => { const r = sr.querySelector('.wae-stage').getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })(),
          loaded: items.filter((it) => { const im = it.querySelector('img'); return im && im.getAttribute('src'); }).length,
          count: sr.querySelector('.wae-gallery-count')?.textContent ?? '',
          hasDownloadAll: Boolean(sr.querySelector('.wae-download-all')),
          downloadLabel: sr.querySelector('.wae-download-all')?.textContent?.trim() ?? '',
          browseHidden: (() => { const el = sr.querySelector('.wae-browse-actions'); return !el || getComputedStyle(el).display === 'none'; })(),
        });
      })()`,
    ),
  );
  report.gallery = galleryView;
  await shot(browser, sid, 'interaction-7-gallery.png');

  // 滚到底：视口外的图片此时才应被请求。
  await evaluate(
    browser,
    sid,
    `(() => { const g = document.querySelector('[data-wae-root]').shadowRoot.querySelector('.wae-gallery'); g.scrollTop = g.scrollHeight; return true; })()`,
  );
  await sleep(900);
  const afterScroll = JSON.parse(
    await evaluate(
      browser,
      sid,
      `(() => {
        const sr = document.querySelector('[data-wae-root]').shadowRoot;
        const items = Array.from(sr.querySelectorAll('.wae-gallery-item'));
        return JSON.stringify({ loaded: items.filter((it) => { const im = it.querySelector('img'); return im && im.getAttribute('src'); }).length, total: items.length });
      })()`,
    ),
  );
  report.galleryAfterScroll = afterScroll;

  await evaluate(
    browser,
    sid,
    `document.querySelector('[data-wae-root]').shadowRoot.querySelector('.wae-gallery-item').click(); true`,
  );
  await sleep(700);
  const galleryZoom = JSON.parse(
    await evaluate(
      browser,
      sid,
      `(() => {
        const sr = document.querySelector('[data-wae-root]').shadowRoot;
        return JSON.stringify({
          hasZoom: !!sr.querySelector('.wae-zoom'),
          counter: sr.querySelector('.wae-zoom-counter')?.textContent ?? '',
          navVisible: getComputedStyle(sr.querySelector('.wae-zoom-next')).display !== 'none',
          src: (sr.querySelector('.wae-zoom-img')?.getAttribute('src') || '').slice(-6),
        });
      })()`,
    ),
  );
  report.galleryZoom = galleryZoom;

  await evaluate(
    browser,
    sid,
    `document.querySelector('[data-wae-root]').shadowRoot.querySelector('.wae-zoom-next').click(); true`,
  );
  await sleep(400);
  const afterNext = JSON.parse(
    await evaluate(
      browser,
      sid,
      `(() => {
        const sr = document.querySelector('[data-wae-root]').shadowRoot;
        return JSON.stringify({ counter: sr.querySelector('.wae-zoom-counter')?.textContent ?? '', src: (sr.querySelector('.wae-zoom-img')?.getAttribute('src') || '').slice(-6) });
      })()`,
    ),
  );
  report.galleryNext = afterNext;
  await shot(browser, sid, 'interaction-8-gallery-zoom.png');

  await evaluate(
    browser,
    sid,
    `document.querySelector('[data-wae-root]').shadowRoot.querySelector('.wae-zoom').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`,
  );
  await sleep(700);
  const galleryClosed = JSON.parse(
    await evaluate(
      browser,
      sid,
      `(() => {
        const sr = document.querySelector('[data-wae-root]').shadowRoot;
        return JSON.stringify({ zoomGone: !sr.querySelector('.wae-zoom'), view: sr.querySelector('.wae-panel').dataset.view });
      })()`,
    ),
  );
  report.galleryClosed = galleryClosed;

  /* 7.5 页面后续挂出更多图片：图集应自动补充并更新张数 */
  await evaluate(
    browser,
    sid,
    `(() => {
      const sr = document.querySelector('[data-wae-root]').shadowRoot;
      const first = sr.querySelector('.wae-gallery-item img');
      if (first) first.dataset.waeStable = '1';
      return true;
    })()`,
  );
  await evaluate(
    browser,
    sid,
    `(async () => {
      const root = document.querySelector('#js_content');
      for (let i = 13; i <= 20; i += 1) {
        const p = document.createElement('p');
        const img = document.createElement('img');
        img.setAttribute('data-src', 'http://127.0.0.1:8898/img/' + i);
        img.setAttribute('data-w', '800');
        img.setAttribute('data-h', '600');
        img.setAttribute('alt', '图' + i);
        p.appendChild(img);
        root.appendChild(p);
      }
      return true;
    })()`,
  );
  await sleep(1200);
  const afterAppend = JSON.parse(
    await evaluate(
      browser,
      sid,
      `(() => {
        const sr = document.querySelector('[data-wae-root]').shadowRoot;
        return JSON.stringify({
          items: sr.querySelectorAll('.wae-gallery-item').length,
          count: sr.querySelector('.wae-gallery-count')?.textContent ?? '',
          scrollTopKept: sr.querySelector('.wae-gallery').scrollTop >= 0,
          firstStable: sr.querySelector('.wae-gallery-item img')?.dataset.waeStable === '1',
        });
      })()`,
    ),
  );
  report.galleryAfterAppend = afterAppend;
  report.diagnostics = JSON.parse(
    await evaluate(
      browser,
      sid,
      `(() => {
        const sr = document.querySelector('[data-wae-root]').shadowRoot;
        return JSON.stringify({
          domImages: document.querySelectorAll('#js_content img').length,
          shadowItems: sr.querySelectorAll('.wae-gallery-item').length,
        });
      })()`,
    ),
  );

  /* 8. 无章节路径：悬浮按钮 → 卡片 → 返回收起 */
  const dockUrl = `${url}?dock=1`;
  const dockTarget = await browser.send('Target.createTarget', { url: dockUrl });
  const dockAttached = await browser.send('Target.attachToTarget', {
    targetId: dockTarget.targetId,
    flatten: true,
  });
  const dockSid = dockAttached.sessionId;
  await browser.send('Runtime.enable', {}, dockSid);
  // 无章节时会先等 3s 的重试窗口再挂载，这里留足时间。
  await sleep(5000);

  const dockInitial = JSON.parse(
    await evaluate(
      browser,
      dockSid,
      `(() => {
        const sr = document.querySelector('[data-wae-root]').shadowRoot;
        const panel = sr.querySelector('.wae-panel');
        const dock = sr.querySelector('.wae-dock-share');
        return JSON.stringify({
          hasDock: !!dock,
          dockLabel: dock ? dock.textContent.trim() : '',
          panelHidden: panel.hidden,
          tocItems: sr.querySelectorAll('.wae-toc-item').length,
        });
      })()`,
    ),
  );
  report.dockInitial = dockInitial;

  await evaluate(
    browser,
    dockSid,
    `document.querySelector('[data-wae-root]').shadowRoot.querySelector('.wae-dock-share').click(); true`,
  );
  await sleep(1200);
  const dockOpened = JSON.parse(
    await evaluate(
      browser,
      dockSid,
      `(() => {
        const sr = document.querySelector('[data-wae-root]').shadowRoot;
        const panel = sr.querySelector('.wae-panel');
        const iv = sr.querySelector('.wae-stage');
        return JSON.stringify({
          panelHidden: panel.hidden,
          imageMode: panel.classList.contains('wae-image-mode'),
          display: getComputedStyle(iv).display,
          actions: Array.from(sr.querySelectorAll('.wae-image-actions .wae-icon-btn')).map((b) => b.textContent.trim()),
        });
      })()`,
    ),
  );
  report.dockOpened = dockOpened;
  await shot(browser, dockSid, 'interaction-6-dock.png');

  await evaluate(
    browser,
    dockSid,
    `document.querySelector('[data-wae-root]').shadowRoot.querySelector('.wae-back').click(); true`,
  );
  await sleep(700);
  const dockClosed = JSON.parse(
    await evaluate(
      browser,
      dockSid,
      `(() => {
        const sr = document.querySelector('[data-wae-root]').shadowRoot;
        return JSON.stringify({ panelHidden: sr.querySelector('.wae-panel').hidden });
      })()`,
    ),
  );
  report.dockClosed = dockClosed;

  report.ok =
    initial.hasPanel &&
    initial.tocItems >= 3 &&
    initial.shareIcons === 1 &&
    initial.toggleNextToShare &&
    afterShare.imageMode &&
    afterShare.slideVisible &&
    afterShare.hasSrc &&
    afterShare.actions.join(',') === '复制,下载' &&
    afterShare.regenerateLabel === '重写' &&
    afterShare.browseHidden &&
    afterRegenerate.calls === 2 &&
    afterRegenerate.lastForce === true &&
    afterRegenerate.label === '重写' &&
    afterRegenerate.hasSrc &&
    afterZoom.hasZoom &&
    afterZoomClose.zoomGone &&
    !afterBack.imageMode &&
    collapsed.shareClickable &&
    dockInitial.hasDock &&
    dockInitial.tocItems === 0 &&
    dockInitial.panelHidden &&
    !dockOpened.panelHidden &&
    dockOpened.display === 'flex' &&
    dockOpened.actions.join(',') === '复制,下载' &&
    dockClosed.panelHidden &&
    galleryView.view === 'gallery' &&
    galleryView.items === 12 &&
    galleryView.columns === 2 &&
    galleryView.objectFit === 'contain' &&
    galleryView.box &&
    galleryView.box.h > 80 &&
    Math.abs(galleryView.box.w - galleryView.box.h) <= 6 &&
    galleryView.stage.h > 200 &&
    galleryView.count === '12 张' &&
    galleryView.hasDownloadAll &&
    galleryView.downloadLabel === '下载' &&
    galleryView.browseHidden &&
    galleryView.loaded > 0 &&
    galleryView.loaded < 12 &&
    afterScroll.loaded === 12 &&
    afterScroll.loaded > galleryView.loaded &&
    afterAppend.items === 20 &&
    afterAppend.count === '20 张' &&
    afterAppend.firstStable === true &&
    galleryZoom.hasZoom &&
    galleryZoom.counter === '1 / 12' &&
    galleryZoom.navVisible &&
    afterNext.counter === '2 / 12' &&
    afterNext.src !== galleryZoom.src &&
    galleryClosed.zoomGone &&
    galleryClosed.view === 'gallery';
} catch (error) {
  report.error = error.message;
} finally {
  chrome.kill('SIGKILL');
}

console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);