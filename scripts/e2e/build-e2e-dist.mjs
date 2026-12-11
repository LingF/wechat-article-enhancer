/**
 * 生成 e2e 专用产物：复制 dist/ 并把 content_scripts 的 matches 换成 127.0.0.1，
 * 让真实 Chrome 能在本地页面上验证注入（不改动 dist/ 本身）。
 * 用法：node scripts/e2e/build-e2e-dist.mjs
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const dist = join(root, 'dist');
const target = join(root, '.e2e-dist');

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
cpSync(dist, target, { recursive: true });

const manifestPath = join(target, 'manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
manifest.content_scripts = [
  {
    matches: ['http://127.0.0.1/*'],
    js: ['content.js'],
    run_at: 'document_idle',
    all_frames: false,
  },
];
manifest.host_permissions = ['http://127.0.0.1/*'];
delete manifest.optional_host_permissions;
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

execFileSync('npx', ['vite', 'build', '-c', 'vite.e2e.config.ts'], { cwd: root, stdio: 'inherit' });

const previewHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>分享图预览</title></head>
<body><script src="./share-preview.js"></script></body></html>`;
writeFileSync(join(target, 'share-preview.html'), previewHtml);

// 交互夹具：假 chrome API + 假公众号正文，直接加载真实的 content.js，
// 用于在浏览器里验证「分享 → 滑入图片 → 复制/下载 → 放大/缩回」全流程。
const SUMMARY = 'Antigravity 经三周高频迭代与缓存优化后体验明显改善，已值得推荐；教程覆盖安装、界面、设置与常用命令的取舍。';
const harnessHtml = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>交互夹具 · 公众号文章</title>
<style>
body{margin:0;background:#f7f7f7;font-family:-apple-system,"PingFang SC",sans-serif}
.paper{max-width:677px;margin:0 auto;background:#fff;padding:32px 20px 120px}
h1{font-size:24px;margin:0 0 8px}#js_name{color:#576b95;font-size:15px;margin-bottom:24px}
h2{font-size:20px;margin:32px 0 12px}p{font-size:16px;line-height:1.9;color:#333}
</style></head>
<body><div class="paper">
<h1 id="activity-name">从0到1带你速通Google Antigravity</h1>
<div id="js_name">数字生命卡兹克</div>
<div id="js_content">
<p>前言：这篇文章讲安装、界面、设置与命令。</p>
<h2>一、安装</h2><p>两种方式。</p>
<h2>二、认识界面</h2><p>界面说明。</p>
<h2>三、修改设置</h2><p>设置说明。</p>
<h2>四、做个好玩的东西</h2><p>示例。</p>
<h2>五、进阶玩法</h2><p>进阶。</p>
${Array.from({ length: 12 }, (_, i) => `<p><img data-src="http://127.0.0.1:8898/img/${i + 1}" data-w="800" data-h="600" alt="图${i + 1}"></p>`).join('\n')}
</div>
</div>
<script>
window.__waeCalls = [];
window.chrome = {
  runtime: {
    id: 'e2e-harness',
    sendMessage: function (message) {
      window.__waeCalls.push({ type: message && message.type, force: Boolean(message && message.force) });
      if (message && message.type === 'WAE_GET_SETTINGS') {
        return Promise.resolve({ ok: true, data: { baseURL: 'https://example.invalid/v1', model: 'e2e-model', hasKey: true, sidebarEnabled: true } });
      }
      if (message && message.type === 'WAE_GENERATE_SUMMARY') {
        return Promise.resolve({ ok: true, data: { summary: ${JSON.stringify(SUMMARY)}, cached: false, model: 'e2e-model', at: Date.now(), truncated: false } });
      }
      if (message && message.type === 'WAE_OPEN_OPTIONS') return Promise.resolve({ ok: true, data: { opened: true } });
      return Promise.resolve({ ok: false, error: { code: 'E_UNKNOWN', message: 'no handler' } });
    },
  },
  storage: { local: { get: function () { return Promise.resolve({}); }, set: function () { return Promise.resolve(); } } },
};
</script>
<script>
// ?dock=1 时去掉标题，模拟「无章节」文章，用于验证悬浮按钮路径。
if (location.search.indexOf('dock=1') !== -1) {
  document.querySelectorAll('#js_content h2').forEach(function (node) {
    var p = document.createElement('p');
    p.textContent = node.textContent;
    node.replaceWith(p);
  });
}
</script>
<script src="./content.js"></script>
</body></html>`;
writeFileSync(join(target, 'harness.html'), harnessHtml);

console.log(`e2e dist written to ${target}`);