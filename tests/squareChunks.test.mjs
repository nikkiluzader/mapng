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

test("a chunk of a turned map is a turned map on the same squares (mcct 2026-12-16: an 8192 map turned 90 degrees, built in chunks)", async () => {
  const { frameBounds, vertexLatLng, gridPosition, isTurned } = await import('../services/mapFrame.js');
  const { levelLattice, squareChunkLayout } = await import('../services/chunkLayout.js');
  const center = { lat: 50.96175, lng: 15.64685 }; const W = 8192; const mpp = 1;
  for (const angle of [90, 30, -117]) {
    const b = frameBounds(center, W * mpp, W * mpp, angle);
    const layout = squareChunkLayout(W);
    const L = levelLattice(center, mpp, W, W, angle);
    assert.equal(L.bounds.angle, b.angle);
    let worst = 0;
    for (const c of [layout[0], layout[5], layout[layout.length - 1]]) {
      const cb = adjustBounds(b, W, W, c.x0, c.y0, c.size);
      assert.ok(isTurned(cb), 'the window keeps the turn');
      assert.equal(cb.angle, b.angle);
      assert.deepEqual(L.chunkBounds(c), cb);
      // (its height samples are the map's own, and a place on the map is at the same square of the chunk)
      for (const [i, j] of [[0, 0], [c.size - 1, 0], [0, c.size - 1], [c.size - 1, c.size - 1], [777, 1234]]) {
        const p = vertexLatLng(cb, c.size, c.size, i, j); const q = vertexLatLng(b, W, W, c.x0 + i, c.y0 + j);
        const g = gridPosition(b, W, W, p.lat, p.lng);
        worst = Math.max(worst, Math.abs(g.gx - (c.x0 + i)), Math.abs(g.gy - (c.y0 + j + 1)), Math.abs(p.lat - q.lat) * 111000, Math.abs(p.lng - q.lng) * 70000);
      }
      // (the north-up box round it holds its four corners)
      for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const [lng, lat] = (await import('../services/mapFrame.js')).gridLngLat(cb, 1, 1, u, v); assert.ok(lat <= cb.north + 1e-9 && lat >= cb.south - 1e-9 && lng >= cb.west - 1e-9 && lng <= cb.east + 1e-9); }
      const cc = L.chunkCenter(c); assert.ok(Math.abs(cc.lat - cb.frame.lat) < 1e-12 && Math.abs(cc.lng - cb.frame.lng) < 1e-12);
    }
    assert.ok(worst < 1e-6, `a chunk's squares off the map's by ${worst}`);
  }
});
