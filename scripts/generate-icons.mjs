import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const GRID_SIZE = 16;
const COLORS = [
  [26, 175, 194, 255],
  [74, 232, 214, 255],
  [153, 240, 140, 255],
];
const pixels = [
  [3, '0000.1.11.2222'],
  [4, '0....1.11.2...'],
  [5, '0.00.1111.2...'],
  [6, '0..0.1.11.2...'],
  [7, '0000.1.11.2222'],
  [10, '2.0000000.1.222'],
  [12, '0.11.111111.2.0'],
].flatMap(([y, row]) => row.split('').flatMap((ch, x) => (ch === '.' ? [] : [[x, y, Number(ch)]])));

const outputDir = resolve(import.meta.dirname, '../public/icons');
mkdirSync(outputDir, { recursive: true });
for (const size of [16, 32, 48, 128, 1024]) {
  writeFileSync(resolve(outputDir, `icon-${size}.png`), createPng(size));
}

function createPng(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const cell = size / GRID_SIZE;
  const block = size === 16 ? 1 : Math.max(2, Math.floor(cell * 0.8));
  const inset = Math.floor((cell - block) / 2);

  for (const [x, y, tone] of pixels) {
    const startX = Math.floor(x * cell) + inset;
    const startY = Math.floor(y * cell) + inset;
    for (let py = startY; py < startY + block; py += 1) {
      for (let px = startX; px < startX + block; px += 1)
        rgba.set(COLORS[tone], (py * size + px) * 4);
    }
  }

  const scanline = size * 4 + 1;
  const raw = Buffer.alloc(scanline * size);
  for (let y = 0; y < size; y += 1)
    rgba.copy(raw, y * scanline + 1, y * size * 4, (y + 1) * size * 4);

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', uint32(size), uint32(size), Buffer.from([8, 6, 0, 0, 0])),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND'),
  ]);
}

function pngChunk(type, ...parts) {
  const data = Buffer.concat(parts);
  const name = Buffer.from(type);
  return Buffer.concat([
    uint32(data.length),
    name,
    data,
    uint32(crc32(Buffer.concat([name, data]))),
  ]);
}

function uint32(v) {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(v >>> 0);
  return out;
}

function crc32(input) {
  let crc = 0xffffffff;
  for (const byte of input) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
