import test from 'node:test';
import assert from 'node:assert/strict';
import { createLevelTerrain, HOLE } from '../services/levelTerrain.js';
import { exportTer } from '../services/exportTer.js';
import { squareChunkLayout } from '../services/chunkLayout.js';

const N = 64;
const hAt = (x, y) => 100 + x * 0.5 + y * 0.25;   // metres, y from the north
const matAt = (x, y) => ((x >> 3) + (y >> 3)) % 3; // 0..2

test('a level filled chunk by chunk is byte for byte the one grid written whole', async () => {
  // the whole map as one grid, through the one-grid writer
  const hm = new Float32Array(N * N); const lm = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { hm[y * N + x] = hAt(x, y); lm[(N - 1 - y) * N + x] = matAt(x, y); }
  let min = Infinity, max = -Infinity; for (const h of hm) { min = Math.min(min, h); max = Math.max(max, h); }
  const names = ['A', 'B', 'C'];
  const whole = new Uint8Array(await (await exportTer({ width: N, height: N, heightMap: hm, minHeight: min, maxHeight: max }, { layerMap: lm, materialNames: names })).blob.arrayBuffer());
  // the same map in chunks of 24 cores with 4 margins, each chunk's materials in its own order
  const lvl = createLevelTerrain(N, { base: min, maxHeight: Math.max(1, Math.ceil(max - min)), materialNames: names });
  for (const c of squareChunkLayout(N, { core: 24, margin: 4 })) {
    const own = ['C', 'A', 'B']; const toOwn = { 0: 1, 1: 2, 2: 0 };
    const h = new Float32Array(c.size * c.size); const l = new Uint8Array(c.size * c.size);
    for (let j = 0; j < c.size; j++) for (let i = 0; i < c.size; i++) {
      const x = c.x0 + i; const y = c.y0 + j;
      h[j * c.size + i] = hAt(x, y); l[(c.size - 1 - j) * c.size + i] = toOwn[matAt(x, y)];
    }
    lvl.putChunk({ win: c, core: c.core, heightMap: h, layerMap: l, chunkNames: own });
  }
  const merged = new Uint8Array(await lvl.toBlob().arrayBuffer());
  assert.equal(merged.length, whole.length);
  assert.deepEqual(merged, whole);
});

test('holes come in from a chunk’s whole window, outside its core too; new materials are appended', () => {
  const lvl = createLevelTerrain(16, { base: 0, maxHeight: 10, materialNames: ['A'] });
  const size = 8; const h = new Float32Array(size * size).fill(5); const l = new Uint8Array(size * size).fill(0);
  l[0] = HOLE; // chunk row 0 from the south = level row y0 + 7 from the north, column x0
  lvl.putChunk({ win: { x0: 4, y0: 4, size }, core: [6, 6, 10, 10], heightMap: h, layerMap: l, chunkNames: ['Z'] });
  assert.deepEqual(lvl.materialNames, ['A', 'Z']);
  assert.equal(lvl.layers[(16 - 1 - 11) * 16 + 4], HOLE);          // (4, 11): outside the core, still a hole
  assert.equal(lvl.layers[(16 - 1 - 7) * 16 + 7], 1);              // a core pixel: Z
  assert.equal(lvl.heights[(16 - 1 - 7) * 16 + 7], Math.floor(5 * 65536 / 10));
  assert.equal(lvl.stats.holes, 1);
});

test('a chunk below the planned range widens it; the heights stored before keep their metres to a step', () => {
  const lvl = createLevelTerrain(16, { base: 100, maxHeight: 20 });
  const size = 8; const a = new Float32Array(size * size).fill(110.5); const b = new Float32Array(size * size).fill(60.25);
  lvl.putChunk({ win: { x0: 0, y0: 0, size }, core: [0, 0, 8, 8], heightMap: a });
  lvl.putChunk({ win: { x0: 8, y0: 0, size }, core: [8, 0, 16, 8], heightMap: b });
  assert.equal(lvl.base, 60); assert.ok(lvl.base + lvl.maxHeight >= 120);
  const m = (x, y) => lvl.base + lvl.heights[(15 - y) * 16 + x] * lvl.maxHeight / 65536;
  const step = lvl.maxHeight / 65536;
  assert.ok(Math.abs(m(3, 3) - 110.5) <= 2 * step, `${m(3, 3)}`);
  assert.ok(Math.abs(m(12, 3) - 60.25) <= step, `${m(12, 3)}`);
  assert.equal(lvl.stats.widened, 1); assert.equal(lvl.stats.clampedLow, 0);
});
