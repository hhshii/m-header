import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const GRID_SIZE = 16;
const ICON_SIZES = [16, 32, 48, 128, 1024];
const COLORS = [
  [26, 175, 194, 255],
  [74, 232, 214, 255],
  [153, 240, 140, 255],
];
const GLYPH_ROWS = [
  '11110101101111',
  '10000101101000',
  '10110111101000',
  '10010101101000',
  '11110101101111',
];
const SIGNAL_PIXELS = [
  [0, 10, 2],
  [2, 10, 0],
  [3, 10, 0],
  [4, 10, 0],
  [5, 10, 0],
  [6, 10, 0],
  [7, 10, 0],
  [8, 10, 0],
  [10, 10, 1],
  [12, 10, 2],
  [13, 10, 2],
  [14, 10, 2],
  [0, 12, 0],
  [2, 12, 1],
  [3, 12, 1],
  [5, 12, 1],
  [6, 12, 1],
  [7, 12, 1],
  [8, 12, 1],
  [9, 12, 1],
  [10, 12, 1],
  [12, 12, 2],
  [14, 12, 0],
];

const pixels = [];
for (const [rowIndex, row] of GLYPH_ROWS.entries()) {
  for (const [x, value] of [...row].entries()) {
    if (value === '1') pixels.push([x, rowIndex + 3, x < 5 ? 0 : x < 10 ? 1 : 2]);
  }
}
pixels.push(...SIGNAL_PIXELS);

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const outputDirectory = resolve(scriptDirectory, '../public/icons');
mkdirSync(outputDirectory, { recursive: true });

for (const size of ICON_SIZES) {
  writeFileSync(resolve(outputDirectory, `icon-${size}.png`), createPng(size));
}

function createPng(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const cell = size / GRID_SIZE;
  const block = size === 16 ? 1 : Math.max(2, Math.floor(cell * 0.8));
  const inset = Math.floor((cell - block) / 2);

  for (const [x, y, tone] of pixels) {
    const [red, green, blue, alpha] = COLORS[tone];
    const startX = Math.floor(x * cell) + inset;
    const startY = Math.floor(y * cell) + inset;
    for (let py = startY; py < startY + block; py += 1) {
      for (let px = startX; px < startX + block; px += 1) {
        const offset = (py * size + px) * 4;
        rgba[offset] = red;
        rgba[offset + 1] = green;
        rgba[offset + 2] = blue;
        rgba[offset + 3] = alpha;
      }
    }
  }

  const scanlineLength = size * 4 + 1;
  const raw = Buffer.alloc(scanlineLength * size);
  for (let y = 0; y < size; y += 1) {
    rgba.copy(raw, y * scanlineLength + 1, y * size * 4, (y + 1) * size * 4);
  }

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

function uint32(value) {
  const output = Buffer.alloc(4);
  output.writeUInt32BE(value >>> 0);
  return output;
}

function crc32(input) {
  let crc = 0xffffffff;
  for (const byte of input) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}
