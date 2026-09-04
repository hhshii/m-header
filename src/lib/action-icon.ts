const GRID_SIZE = 16;
const TOOLBAR_ICON_SIZES = [16, 32, 48, 128];
const ACTIVE_COLORS = [
  [26, 175, 194, 255],
  [74, 232, 214, 255],
  [153, 240, 140, 255],
] as const;
const INACTIVE_COLORS = [
  [74, 74, 74, 255],
  [132, 132, 132, 255],
  [190, 190, 190, 255],
] as const;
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
] as const;

const PIXELS: Array<readonly [number, number, number]> = [];
for (const [rowIndex, row] of GLYPH_ROWS.entries()) {
  for (const [x, value] of [...row].entries()) {
    if (value === '1') PIXELS.push([x, rowIndex + 3, x < 5 ? 0 : x < 10 ? 1 : 2]);
  }
}
PIXELS.push(...SIGNAL_PIXELS);

export function createToolbarIconImageData(enabled: boolean): Record<number, ImageData> {
  return Object.fromEntries(
    TOOLBAR_ICON_SIZES.map((size) => [size, createIconImageData(size, enabled)]),
  );
}

function createIconImageData(size: number, enabled: boolean): ImageData {
  const colors = enabled ? ACTIVE_COLORS : INACTIVE_COLORS;
  const rgba = new Uint8ClampedArray(size * size * 4);
  const cell = size / GRID_SIZE;
  const block = size === 16 ? 1 : Math.max(2, Math.floor(cell * 0.8));
  const inset = Math.floor((cell - block) / 2);

  for (const [x, y, tone] of PIXELS) {
    const [red, green, blue, alpha] = colors[tone];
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

  return new ImageData(rgba, size, size);
}
