/** 读取 tests/fixtures 下的 HTML 片段并解析成独立 Document（不改动当前测试文档）。 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** vitest 的 cwd 是项目根目录；用 cwd 定位，避免 import.meta.url 被 Vite 改写成站点路径。 */
export function readFixtureHtml(name: string): string {
  return readFileSync(resolve(process.cwd(), 'tests/fixtures', name), 'utf8');
}

export function fixtureDocument(name: string): Document {
  return new DOMParser().parseFromString(readFixtureHtml(name), 'text/html');
}