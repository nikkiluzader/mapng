// chunkedGenerate.js: when a shape is chunked, the overview's footprint, and the Generate calls made.
import test from 'node:test';
import assert from 'node:assert/strict';
import { needsChunks, scaleFootprint, generateChunked, paddedSide } from '../services/chunkedGenerate.js';

test('chunked only past the one-grid cap', () => {
  assert.equal(paddedSide(12425, 18544), 32768);
  assert.equal(needsChunks(12425, 18544), true); assert.equal(needsChunks(16000, 300), false);
});
test('overview footprint: every coarse pixel any fine footprint touches', () => {
  const s = scaleFootprint({ runs: [[0, 5, 9], [7, 0, 2]] }, 10, 8, 4);
  assert.equal(s.width, 3); assert.equal(s.height, 2);
  assert.deepEqual(s.runs, [[0, 1, 3], [1, 0, 1]]);
});
test('Generate: every chunk fetched (cached), then the overview, which carries what the export needs', async () => {
  const calls = [];
  const fetch = async (c, size, o) => { calls.push({ size, o }); return { width: typeof size === 'object' ? size.width : size }; };
  const td = await generateChunked({ fetch, center: { lat: 10, lng: 20 }, W: 3000, H: 1000, mpp: 1, footprint: [[0, 0, 3000, 1000]], size: 1024, overlap: 256 });
  const chunkCalls = calls.filter((c) => c.o.targetBounds);
  assert.ok(chunkCalls.length >= 4); assert.ok(chunkCalls.every((c) => c.o.targetBounds && c.size === 1024));
  assert.equal(calls.at(-1).o.targetBounds, undefined);
  assert.equal(td.chunked.W, 3000); assert.equal(td.chunked.size, 1024); assert.ok(td.chunked.footprint.runs.length === 1000);
});
test('Generate for tiles: the tiles fetched whole when asset files are wanted, the chunks only for a level', async () => {
  const run = async (prefetch) => {
    const calls = [];
    const fetch = async (c, size, o) => { calls.push({ c, size, o }); return { width: typeof size === 'object' ? size.width : size, minHeight: 100 + calls.length, maxHeight: 200 + calls.length * 10 }; };
    const tileRects = [[0, 0, 512, 512], [0, 2488, 512, 512]];
    const td = await generateChunked({ fetch, center: { lat: 10, lng: 20 }, W: 512, H: 3000, mpp: 1, footprint: tileRects, generationOptions: { tiles: { list: [] }, raw: true }, size: 1024, overlap: 256, tileRects, prefetch });
    return { td, chunkCalls: calls.filter((c) => c.o.targetBounds && !c.o.assetTile), tileCalls: calls.filter((c) => c.o.assetTile), last: calls.at(-1) };
  };
  // a level only: as before, no tiles
  let r = await run({ chunks: true, tiles: false });
  assert.ok(r.chunkCalls.length >= 2); assert.equal(r.tileCalls.length, 0);
  assert.deepEqual(r.td.chunked.prefetched, { chunks: true, tiles: false }); assert.equal(r.td.chunked.tileHeightRange, undefined);
  // asset files only: the tiles, no chunks
  r = await run({ chunks: false, tiles: true });
  assert.equal(r.chunkCalls.length, 0); assert.equal(r.tileCalls.length, 2);
  assert.deepEqual(r.td.chunked.prefetched, { chunks: false, tiles: true });
  assert.deepEqual(r.td.chunked.tileHeightRange, { min: 101, max: 220 });
  for (const c of r.tileCalls) { assert.equal(c.size, 512); assert.equal(c.o.tiles, undefined); assert.equal(c.o.footprint, undefined); assert.equal(c.o.raw, true); assert.equal(c.o.processingMetersPerPixel, 1); }
  assert.equal(r.last.o.targetBounds, undefined);   // (the overview last)
  assert.ok(r.td.chunked.generationOptions.tiles);
  // both
  r = await run({ chunks: true, tiles: true });
  assert.ok(r.chunkCalls.length >= 2); assert.equal(r.tileCalls.length, 2);
  // nothing said (a road, an older caller): the chunks
  r = await run(null);
  assert.ok(r.chunkCalls.length >= 2); assert.equal(r.tileCalls.length, 0);
});
test('a tile fetched at Generate is asked for exactly as its asset files ask for it', async () => {
  const { tileRequest, fullTileParts } = await import('../services/tileAssets.js');
  const { layoutGrid } = await import('../services/tileLayout.js');
  const R = 512; const list = [{ dx: 0, dy: 0 }, { dx: 0.5, dy: 40 }];
  const g = layoutGrid(list.map((t) => ({ dx: Math.round(t.dx * R), dy: Math.round(t.dy * R) })), R);
  const calls = [];
  const fetch = async (c, size, o) => { calls.push({ c, size, o }); return { width: 1, minHeight: 0, maxHeight: 1 }; };
  const td = await generateChunked({ fetch, center: { lat: 46.5, lng: 8.1 }, W: g.width, H: g.height, mpp: 2, footprint: g.rects, generationOptions: { tiles: { list, tilePx: R }, generateOSMTextureAsset: true }, tileRects: g.rects, prefetch: { chunks: false, tiles: true } });
  td.tiles = { list, tilePx: R };
  const parts = fullTileParts(td); assert.equal(parts.length, 2);
  parts.forEach((p, i) => {
    const rq = tileRequest(td.chunked, p); const made = calls[i]; const { chunkPrefetch: _c, ...o } = made.o;
    assert.deepEqual(rq.center, made.c); assert.equal(rq.size, made.size); assert.deepEqual(rq.options, o);
  });
});
