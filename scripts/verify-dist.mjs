/**
 * 构建产物自检：manifest 合法性、引用文件存在性、MV3 约束、体积与远程资源。
 * 用法：node scripts/verify-dist.mjs（npm run build 结尾自动执行）
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const dist = join(root, 'dist');

const problems = [];
const warnings = [];
const fail = (message) => problems.push(message);
const warn = (message) => warnings.push(message);

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

if (!existsSync(dist)) {
  fail('dist/ 不存在，请先运行构建');
} else {
  const allFiles = walk(dist);
  const relFiles = allFiles.map((file) => relative(dist, file).split('\\').join('/'));
  const fileSet = new Set(relFiles);

  /* ---------------------------- manifest ---------------------------- */
  const manifestPath = join(dist, 'manifest.json');
  let manifest = null;
  if (!existsSync(manifestPath)) {
    fail('dist/manifest.json 缺失');
  } else {
    try {
      manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    } catch (error) {
      fail(`manifest.json 解析失败：${error.message}`);
    }
  }

  if (manifest) {
    if (manifest.manifest_version !== 3) fail('manifest_version 必须为 3');
    for (const field of ['name', 'version', 'description']) {
      if (!manifest[field]) fail(`manifest 缺少字段 ${field}`);
    }
    if (!/^\d+\.\d+\.\d+$/.test(String(manifest.version))) {
      fail(`manifest.version 需为 x.y.z 形式：${manifest.version}`);
    }

    const referenced = new Set();
    const addRef = (value, label) => {
      if (!value) return;
      const clean = String(value).replace(/^\/+/, '');
      referenced.add(clean);
      if (!fileSet.has(clean)) fail(`manifest.${label} 引用的文件不存在：${value}`);
    };

    addRef(manifest.background?.service_worker, 'background.service_worker');
    addRef(manifest.action?.default_popup, 'action.default_popup');
    addRef(manifest.options_ui?.page ?? manifest.options_page, 'options_ui.page');
    for (const [size, icon] of Object.entries(manifest.icons ?? {})) addRef(icon, `icons.${size}`);
    for (const [size, icon] of Object.entries(manifest.action?.default_icon ?? {})) {
      addRef(icon, `action.default_icon.${size}`);
    }
    for (const [index, script] of (manifest.content_scripts ?? []).entries()) {
      for (const js of script.js ?? []) addRef(js, `content_scripts[${index}].js`);
      for (const css of script.css ?? []) addRef(css, `content_scripts[${index}].css`);
    }

    /* --------------------------- 权限约束 --------------------------- */
    const permissions = new Set(manifest.permissions ?? []);
    for (const permission of permissions) {
      if (permission === 'storage') continue;
      fail(`出现非预期权限：${permission}`);
    }
    const hosts = manifest.host_permissions ?? [];
    if (hosts.length !== 1 || hosts[0] !== 'https://mp.weixin.qq.com/*') {
      fail(`host_permissions 只允许 mp.weixin.qq.com，实际：${hosts.join(', ')}`);
    }
    const optionalHosts = manifest.optional_host_permissions ?? [];
    if (!optionalHosts.includes('https://*/*')) {
      fail('缺少 optional_host_permissions: https://*/*（LLM baseURL 运行时授权需要）');
    }
    if (manifest.externally_connectable) fail('不应声明 externally_connectable');
    if (manifest.web_accessible_resources?.length) {
      fail('不应声明 web_accessible_resources（本扩展不向页面暴露资源）');
    }
    if (!manifest.content_security_policy?.extension_pages) {
      fail('缺少 content_security_policy.extension_pages');
    } else if (!/script-src 'self'/.test(manifest.content_security_policy.extension_pages)) {
      fail("CSP 必须包含 script-src 'self'");
    }

    const contentScripts = manifest.content_scripts ?? [];
    if (contentScripts.length !== 1) fail(`content_scripts 期望 1 项，实际 ${contentScripts.length}`);
    const matches = contentScripts[0]?.matches ?? [];
    if (matches.length !== 1 || matches[0] !== 'https://mp.weixin.qq.com/*') {
      fail(`content_scripts.matches 只允许 mp.weixin.qq.com，实际：${matches.join(', ')}`);
    }
    if (contentScripts[0]?.all_frames) warn('all_frames 为 true 可能导致多 frame 重复注入 UI');
  }

  /* ----------------------------- JS 安全 ---------------------------- */
  const jsFiles = relFiles.filter((file) => file.endsWith('.js'));
  if (jsFiles.length === 0) fail('dist 中没有任何 JS 产物');

  // 允许：XML 命名空间、Vue 错误文档链接、默认 baseURL 域名（不会被自动加载）
  const allowedRemote = [
    /www\.w3\.org/i,
    /vuejs\.org/i,
    /mp\.weixin\.qq\.com/i,
    /token-plan\.cn-beijing\.maas\.aliyuncs\.com/i,
    /localhost/i,
    /127\.0\.0\.1/i,
  ];
  const remoteHits = [];

  for (const file of jsFiles) {
    const source = readFileSync(join(dist, file), 'utf8');
    if (/\beval\s*\(/.test(source)) fail(`${file} 含 eval(`);
    if (/\bnew\s+Function\s*\(/.test(source)) fail(`${file} 含 new Function(`);
    if (source.includes('sourceMappingURL=')) fail(`${file} 含 sourcemap 引用`);
    if (source.length > 2_000_000) warn(`${file} 体积 ${(source.length / 1024).toFixed(0)}KB 偏大`);

    for (const match of source.matchAll(/https?:\/\/[^\s"'`)\\]+/g)) {
      const url = match[0];
      if (allowedRemote.some((pattern) => pattern.test(url))) continue;
      remoteHits.push(`${file}: ${url}`);
    }
  }
  if (remoteHits.length > 0) {
    fail(`发现非白名单远程资源引用：\n    ${remoteHits.slice(0, 10).join('\n    ')}`);
  }

  /* -------------------------- 内容脚本形态 -------------------------- */
  const contentPath = join(dist, 'content.js');
  if (!existsSync(contentPath)) {
    fail('dist/content.js 缺失');
  } else {
    const source = readFileSync(contentPath, 'utf8');
    const head = source.slice(0, 400);
    const looksIife = /^(var\s|\(function\s*\(|\(\(\)\s*=>|\/\*)/.test(head.trimStart());
    if (!looksIife) fail(`content.js 不是 IIFE 形态（头部：${head.slice(0, 120)}）`);
    if (/^\s*(import|export)\s/m.test(source)) fail('content.js 含 ESM 语句，MV3 内容脚本无法加载');
    if (/\bimport\s*\(/.test(source)) fail('content.js 含动态 import()，可能未被内联');
  }

  const bgPath = join(dist, 'background.js');
  if (!existsSync(bgPath)) {
    fail('dist/background.js 缺失');
  } else {
    const source = readFileSync(bgPath, 'utf8');
    if (/\beval\s*\(/.test(source)) fail('background.js 含 eval(');
  }

  /* ---------------------------- 页面 HTML --------------------------- */
  for (const page of ['options.html']) {
    const pagePath = join(dist, page);
    if (!existsSync(pagePath)) {
      fail(`dist/${page} 缺失`);
      continue;
    }
    const html = readFileSync(pagePath, 'utf8');
    if (/<script[^>]+src=["']https?:/i.test(html)) fail(`${page} 引用了远程脚本`);
    for (const match of html.matchAll(/(?:src|href)="\.?\/?([^"]+)"/g)) {
      const target = match[1];
      if (target.startsWith('http') || target.startsWith('data:')) continue;
      const clean = target.replace(/^\.\//, '');
      if (!fileSet.has(clean)) fail(`${page} 引用的资源不存在：${clean}`);
    }
  }

  /* ---------------------------- 其它检查 ---------------------------- */
  for (const file of relFiles) {
    if (extname(file) === '.map') fail(`不应打包 sourcemap：${file}`);
    if (file.startsWith('node_modules/')) fail(`不应打包 node_modules：${file}`);
    if (file.endsWith('.ts')) fail(`不应打包 TS 源文件：${file}`);
  }

  for (const size of [16, 32, 48, 128]) {
    const iconPath = join(dist, 'icons', `icon${size}.png`);
    if (!existsSync(iconPath)) {
      fail(`缺少图标 icons/icon${size}.png`);
      continue;
    }
    const buffer = readFileSync(iconPath);
    const signature = buffer.subarray(0, 8).toString('hex');
    if (signature !== '89504e470d0a1a0a') fail(`icon${size}.png 不是合法 PNG`);
    if (buffer.readUInt32BE(16) !== size) fail(`icon${size}.png 宽度不是 ${size}`);
  }

  const totalBytes = allFiles.reduce((sum, file) => sum + statSync(file).size, 0);
  console.log(`\n产物文件 ${allFiles.length} 个，合计 ${(totalBytes / 1024).toFixed(1)}KB`);
  for (const file of relFiles.sort()) {
    console.log(`  - ${file} (${(statSync(join(dist, file)).size / 1024).toFixed(1)}KB)`);
  }
}

if (warnings.length > 0) {
  console.log('\n⚠️  警告：');
  for (const warning of warnings) console.log(`  - ${warning}`);
}

if (problems.length > 0) {
  console.error('\n❌ 产物自检未通过：');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

console.log('\n✅ dist 产物自检通过');