import test from 'node:test';
import assert from 'node:assert/strict';
import { cropLandCover } from '../services/squareChunks.js';
import { cropHeightmap, adjustBounds } from '../services/cropTerrain.js';

test("a chunk's land cover is the map's over its window, cell for cell", () => {
  const n = 64; const W = 4096; const grid = new Uint8Array(n * n);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) grid[r * n + c] = (r * 7 + c * 3) % 251;
  const lc = { grid, n };
  const x0 = 1920; const y0 = 0; const size = 2176;
  const part = cropLandCover(lc, W, x0, y0, size);
  assert.equal(part.n, Math.round((n * size) / W));
  // (every cell's middle reads the map's cell under it)
  for (let r = 0; r < part.n; r++) for (let c = 0; c < part.n; c++) {
    const gx = x0 + ((c + 0.5) * size) / part.n; const gy = y0 + ((r + 0.5) * size) / part.n;
    assert.equal(part.grid[r * part.n + c], grid[Math.floor((gy / W) * n) * n + Math.floor((gx / W) * n)]);
  }
});

test("a chunk's heights and bounds are the map's on its window", () => {
  const W = 64; const hm = new Float32Array(W * W).map((_, i) => i);
  const b = { north: 10, south: 9, west: 20, east: 21 };
  const x0 = 16; const y0 = 8; const size = 32;
  const h = cropHeightmap(hm, W, W, x0, y0, size);
  assert.equal(h[0], y0 * W + x0); assert.equal(h[size * size - 1], (y0 + size - 1) * W + x0 + size - 1);
  const cb = adjustBounds(b, W, W, x0, y0, size);
  assert.ok(Math.abs(cb.west - (20 + x0 / W)) < 1e-12 && Math.abs(cb.north - (10 - y0 / W)) < 1e-12);
  assert.ok(Math.abs(cb.east - cb.west - size / W) < 1e-12);
});
