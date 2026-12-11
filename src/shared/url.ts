/** URL 归一化与缓存键。剔除会变化的追踪参数，保证同一文章命中同一缓存。 */

const TRACKING_PARAMS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'from',
  'clicktime',
  'enterid',
  'scene',
  'subscene',
  'sessionid',
  'chksm',
  'ascene',
  'devicetype',
  'version',
  'nettype',
  'lang',
  'exportkey',
  'pass_ticket',
  'wx_header',
];

export function normalizeUrl(input: string): string {
  try {
    const url = new URL(input);
    url.hash = '';
    for (const key of TRACKING_PARAMS) url.searchParams.delete(key);
    // 参数顺序归一化，避免同参数不同顺序产生不同键。
    const sorted = [...url.searchParams.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    url.search = '';
    for (const [key, value] of sorted) url.searchParams.append(key, value);
    return url.toString();
  } catch {
    return input.trim();
  }
}

/** FNV-1a 32 位，用于生成短且稳定的缓存键片段（非安全用途）。 */
export function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** 缓存键：归一化 URL + 模型 + 提示词版本。 */
export function cacheKeyParts(url: string, model: string, promptVersion: string): string {
  return `${normalizeUrl(url)}\u0000${model}\u0000${promptVersion}`;
}

export function cacheKey(url: string, model: string, promptVersion: string): string {
  const parts = cacheKeyParts(url, model, promptVersion);
  return `${fnv1a(parts)}${fnv1a(parts.split('').reverse().join(''))}`;
}