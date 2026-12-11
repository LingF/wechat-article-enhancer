/**
 * 生成扩展图标（无第三方依赖）：蓝底圆角方块 + 三条白色目录线。
 * 用法：npm run icons
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'public', 'icons');
mkdirSync(outDir, { recursive: true });

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function roundRectAlpha(x, y, size, radius) {
  // 返回 0..1 的覆盖度（简易 2x2 超采样）
  const inside = (px, py) => {
    if (px < 0 || py < 0 || px >= size || py >= size) return false;
    const cx = Math.min(Math.max(px, radius), size - radius);
    const cy = Math.min(Math.max(py, radius), size - radius);
    const dx = px - cx;
    const dy = py - cy;
    return dx * dx + dy * dy <= radius * radius;
  };
  const samples = [
    [x + 0.25, y + 0.25],
    [x + 0.75, y + 0.25],
    [x + 0.25, y + 0.75],
    [x + 0.75, y + 0.75],
  ];
  return samples.filter(([px, py]) => inside(px, py)).length / 4;
}

function makePng(size) {
  const radius = size * 0.22;
  const bg = [47, 111, 237];
  const lineColor = [255, 255, 255];
  const lineTop = size * 0.34;
  const lineGap = size * 0.16;
  const lineHeight = Math.max(1, Math.round(size * 0.075));
  const lineLeft = size * 0.22;
  const lineWidths = [0.56, 0.44, 0.34];

  const raw = Buffer.alloc(size * (size * 4 + 1));
  let offset = 0;
  for (let y = 0; y < size; y += 1) {
    raw[offset] = 0; // filter: none
    offset += 1;
    for (let x = 0; x < size; x += 1) {
      const alpha = roundRectAlpha(x, y, size, radius);
      let r = bg[0];
      let g = bg[1];
      let b = bg[2];

      const lineIndex = Math.floor((y - lineTop) / lineGap);
      const inLine =
        y >= lineTop && lineIndex >= 0 && lineIndex < 3 && y < lineTop + lineIndex * lineGap + lineHeight;
      if (inLine) {
        const width = lineWidths[lineIndex] * size;
        if (x >= lineLeft && x < lineLeft + width) {
          r = lineColor[0];
          g = lineColor[1];
          b = lineColor[2];
        }
      }

      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
      raw[offset + 3] = Math.round(alpha * 255);
      offset += 4;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [16, 32, 48, 128]) {
  const file = join(outDir, `icon${size}.png`);
  writeFileSync(file, makePng(size));
  console.log(`wrote ${file}`);
}