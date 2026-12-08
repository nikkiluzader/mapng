// services/chunkLayout.js: chunks over a footprint, cores tiling it once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chunkLayout, chunkOwnerKey } from '../services/chunkLayout.js';
import { shapeArea } from '../services/batchShape.js';
import { corridorGrid } from '../services/roadCorridor.js';

const D = 1 / 111320; const P = (x, y) => ({ lat: y * D, lng: x * D });

test('a footprint inside one core: one chunk, all of it', () => {
  const ch = chunkLayout([[100, 100, 500, 500]], 1500, 1500);
  assert.equal(ch.length, 1); assert.equal(ch[0].area, 250000);
});

test('the cores split the footprint exactly once; chunks overlap by the overlap', () => {
  const W = 6000; const H = 1000;
  const ch = chunkLayout([[0, 0, W, H]], W, H);
  assert.equal(ch.reduce((n, c) => n + c.area, 0), W * H);
  const a = ch.find((c) => c.a === 0); const b = ch.find((c) => c.a === 1 && c.b === 0);
  assert.equal(a.x0 + a.size - b.x0, 256);
  assert.equal(chunkOwnerKey(1791, 10), '0_0'); assert.equal(chunkOwnerKey(1792, 10), '1_0');
});

test('a long diagonal road: few chunks against its box, the footprint kept once, each chunk its own part', () => {
  // ~23 km diagonal with bends, 275 m either side
  const pts = []; for (let k = 0; k <= 60; k++) pts.push(P(k * 220 + 400 * Math.sin(k / 5), k * 300));
  const g = corridorGrid(pts, 275, 1);
  const ch = chunkLayout({ runs: g.runs }, g.width, g.height);
  const total = ch.reduce((n, c) => n + c.area, 0);
  assert.equal(total, g.areaPx);
  const boxChunks = Math.ceil(g.width / 1792) * Math.ceil(g.height / 1792);
  assert.ok(ch.length < boxChunks / 2, `${ch.length} chunks of ${boxChunks} in the box`);
  // a chunk's own runs hold at least its core's part
  for (const c of ch) assert.ok(shapeArea({ runs: c.runs }, c.size) >= c.area);
});

// A chunk is a map in the level's own frame: its samples are the level's samples.
test("a chunk's height samples are the level's, at any latitude", async () => {
  const { levelLattice, chunkLayout } = await import('../services/chunkLayout.js');
  const { frameBounds, vertexLatLng, metresPerDegree } = await import('../services/mapFrame.js');
  for (const lat of [0, 34.7, 60, -70]) {
    const center = { lat, lng: 10.7 }; const W = 6000; const H = 3000; const mpp = 1;
    const L = levelLattice(center, mpp, W, H);
    const level = frameBounds(center, W * mpp, H * mpp);
    const chunks = chunkLayout([[0, 0, W, H]], W, H, { size: 2048, overlap: 256 });
    assert.ok(chunks.length >= 6);
    for (const c of chunks) {
      const b = L.chunkBounds(c);
      for (const [i, j] of [[0, 0], [5, 9], [c.size - 1, c.size - 1], [1024, 77]]) {
        const mine = vertexLatLng(b, c.size, c.size, i, j); const levels = vertexLatLng(level, W, H, c.x0 + i, c.y0 + j);
        assert.ok(Math.abs(mine.lat - levels.lat) < 1e-10 && Math.abs(mine.lng - levels.lng) < 1e-10, `lat ${lat} chunk ${c.key} sample ${i},${j}`);
      }
      // where the merge puts the chunk: its centre's offset in metres is its centre's place in the level's frame
      const o = L.chunkOffsetM(c); const cc = L.chunkCenter(c); const k = metresPerDegree(center.lat);
      assert.ok(Math.abs((cc.lng - center.lng) * k.lng - o.x) < 1e-6 && Math.abs((cc.lat - center.lat) * k.lat - o.y) < 1e-6);
    }
    // two neighbours share the samples of their overlap
    const a = chunks[0]; const n = chunks.find((c) => c !== a && c.y0 === a.y0 && c.x0 > a.x0 && c.x0 < a.x0 + a.size);
    const pa = vertexLatLng(L.chunkBounds(a), a.size, a.size, n.x0 - a.x0 + 10, 100); const pn = vertexLatLng(L.chunkBounds(n), n.size, n.size, 10, 100);
    assert.ok(Math.abs(pa.lat - pn.lat) < 1e-10 && Math.abs(pa.lng - pn.lng) < 1e-10);
  }
});

// ── square maps (plan "Phase 2") ────────────────────────────────────────────
import { squareChunkLayout, SQUARE_CORE_PX, SQUARE_MARGIN_PX } from '../services/chunkLayout.js';

test('a square map up to the core size is one chunk: the map itself', () => {
  for (const W of [512, 1024, 2048]) {
    const ch = squareChunkLayout(W);
    assert.equal(ch.length, 1);
    assert.deepEqual([ch[0].x0, ch[0].y0, ch[0].size], [0, 0, W]);
    assert.deepEqual(ch[0].core, [0, 0, W, W]);
  }
});

test('square maps: cores tile the map once, windows are squares inside it with a margin on every inner side', () => {
  for (const W of [4096, 8192, 16384, 3000, 5000]) {
    const ch = squareChunkLayout(W);
    const n = Math.ceil(W / SQUARE_CORE_PX);
    assert.equal(ch.length, n * n, `W ${W}`);
    let area = 0;
    for (const c of ch) {
      const [cx0, cy0, cx1, cy1] = c.core; area += (cx1 - cx0) * (cy1 - cy0);
      assert.ok(c.x0 >= 0 && c.y0 >= 0 && c.x0 + c.size <= W && c.y0 + c.size <= W, `window inside the map (W ${W}, ${c.key})`);
      assert.ok(c.x0 <= cx0 && c.y0 <= cy0 && c.x0 + c.size >= cx1 && c.y0 + c.size >= cy1, `window holds its core (${c.key})`);
      if (cx0 > 0) assert.ok(cx0 - c.x0 >= SQUARE_MARGIN_PX, `west margin (${c.key})`);
      if (cy0 > 0) assert.ok(cy0 - c.y0 >= SQUARE_MARGIN_PX, `north margin (${c.key})`);
      if (cx1 < W) assert.ok(c.x0 + c.size - cx1 >= SQUARE_MARGIN_PX, `east margin (${c.key})`);
      if (cy1 < W) assert.ok(c.y0 + c.size - cy1 >= SQUARE_MARGIN_PX, `south margin (${c.key})`);
      assert.equal(c.runs.length, c.size);
    }
    assert.equal(area, W * W, `cores cover W ${W} exactly once`);
    // (no two cores overlap: they come from one set of edges, checked by the area sum and this)
    const owner = new Map();
    for (const c of ch) for (const x of [c.core[0], c.core[2] - 1]) for (const y of [c.core[1], c.core[3] - 1]) {
      const k = `${x},${y}`; assert.ok(!owner.has(k), `corner ${k} in one core`); owner.set(k, c.key);
    }
  }
});

test('square maps: the work against one grid stays near the planned figures', () => {
  const work = (W) => squareChunkLayout(W).reduce((s, c) => s + c.size * c.size, 0) / (W * W);
  assert.ok(Math.abs(work(4096) - 1.129) < 0.01, `4096: ${work(4096)}`);
  for (const W of [8192, 16384]) assert.ok(work(W) < 1.27, `${W}: ${work(W)}`);
});
