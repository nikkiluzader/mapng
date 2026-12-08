// The chunk store (services/chunkWork.js) and a square map's export resuming from it (services/squareChunks.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createChunkWork, levelFingerprint, bedWindow, bedsFromWindow } from '../services/chunkWork.js';

function memoryBackend() {
  const files = new Map();
  return {
    files,
    async write(name, bytes) { files.set(name, new Uint8Array(bytes)); },
    async read(name) { return files.has(name) ? files.get(name) : null; },
    async remove(prefix) { for (const k of [...files.keys()]) if (k === prefix || k.startsWith(`${prefix}/`)) files.delete(k); },
    async clear() { files.clear(); },
    async free() { return 1e12; },
  };
}

test('a record comes back as it went in: typed arrays, blobs, long text and plain fields', async () => {
  const w = createChunkWork(memoryBackend(), { fingerprint: 'a' });
  await w.open();
  const heights = new Float32Array([1.5, -2, 3.25]);
  const long = 'x'.repeat(5000);
  await w.putInput('0_0', { heightMap: heights, grid: new Uint8Array([7, 8]), tex: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), report: long, bounds: { north: 1, south: 0 }, none: null });
  const r = await w.getInput('0_0');
  assert.deepEqual([...r.heightMap], [1.5, -2, 3.25]);
  assert.ok(r.heightMap instanceof Float32Array);
  assert.deepEqual([...r.grid], [7, 8]);
  assert.equal(r.tex.type, 'image/png');
  assert.deepEqual([...new Uint8Array(await r.tex.arrayBuffer())], [1, 2, 3]);
  assert.equal(r.report, long);
  assert.deepEqual(r.bounds, { north: 1, south: 0 });
  assert.equal(r.none, null);
  assert.equal(await w.hasInput('0_0'), true);
  await w.dropInput('0_0');
  assert.equal(await w.hasInput('0_0'), false);
  assert.equal(await w.getInput('0_0'), null);
});

test('a record cut off before its meta.json is not there', async () => {
  const b = memoryBackend();
  const w = createChunkWork(b, { fingerprint: 'a' });
  await w.open();
  await w.putInput('1_0', { heightMap: new Float32Array(4) });
  b.files.delete('in_1_0/meta.json');
  assert.equal(await w.getInput('1_0'), null);
});

test('the store keeps finished chunks for the same level and clears them for another', async () => {
  const b = memoryBackend();
  let w = createChunkWork(b, { fingerprint: 'one' });
  assert.equal((await w.open()).finished.size, 0);
  await w.putResult('0_0', { zip: new Uint8Array([80, 75]), finalMinHeight: 3, finalRoads: [{ wayId: 'w1', x: Float64Array.from([1.25, 2]), z: Float64Array.from([3.5, 4]) }] }, new Set(['0_0']));
  w = createChunkWork(b, { fingerprint: 'one' });
  const again = await w.open();
  assert.deepEqual([...again.finished], ['0_0']);
  const r = await w.getResult('0_0');
  assert.deepEqual([...r.zip], [80, 75]);
  assert.equal(r.finalMinHeight, 3);
  // (the solved roads' stations come back as typed arrays, not objects with numeric keys)
  assert.ok(r.finalRoads[0].x instanceof Float64Array);
  assert.deepEqual([...r.finalRoads[0].x], [1.25, 2]);
  assert.deepEqual([...r.finalRoads[0].z], [3.5, 4]);
  w = createChunkWork(b, { fingerprint: 'two' });
  assert.equal((await w.open()).finished.size, 0);
  assert.equal(await w.getResult('0_0'), null);
});

test("a level's fingerprint follows its map and settings, not the run's plumbing", () => {
  const td = { width: 4, height: 4, bounds: { north: 1 }, minHeight: 0, maxHeight: 9, heightMap: new Float32Array(16).fill(2), osmFeatures: [1, 2] };
  const a = levelFingerprint(td, { roadType: 'decal', onProgress: () => {}, zipSink: { write() {} } });
  assert.equal(a, levelFingerprint(td, { roadType: 'decal' }));
  assert.notEqual(a, levelFingerprint(td, { roadType: 'mesh' }));
  const td2 = { ...td, heightMap: new Float32Array(16).fill(2) }; td2.heightMap[5] = 2.5;
  assert.notEqual(a, levelFingerprint(td2, { roadType: 'decal' }));
});

test("a chunk's lake bed kept as a window gives the same pixels back, keep honoured", () => {
  const set = new Map([[1, 4.5], [3, 2]]);
  const beds = { apply(fn) { let n = 0; for (const [i, v] of set) if (fn(i, v) !== false) n++; return n; } };
  const a = bedWindow(beds, 2);
  assert.ok(Number.isNaN(a[0]));
  const got = [];
  const n = bedsFromWindow(a).apply((i, v) => { got.push([i, v]); }, (i) => i === 3);
  assert.equal(n, 1);
  assert.deepEqual(got, [[1, 4.5]]);
  assert.equal(bedWindow({ apply: () => 0 }, 2), null);
  assert.equal(bedsFromWindow(null).apply(() => true), 0);
});

test('a square map stopped in its third chunk resumes there: the first two are read back, not exported again', async () => {
  const { installBrowserShims } = await import('../desktop/runner/browserShims.mjs');
  installBrowserShims({ assetsDir: path.resolve('public'), apiOrigin: 'https://mapng.com' });
  const { default: JSZip } = await import('jszip');
  const { exportSquareInChunks } = await import('../services/squareChunks.js');
  const W = 64;
  const heightMap = new Float32Array(W * W); for (let i = 0; i < heightMap.length; i++) heightMap[i] = 100 + (i % W) * 0.1;
  const mkTd = () => ({ width: W, height: W, heightMap: heightMap.slice(), minHeight: 100, maxHeight: 106.3, bounds: { north: 41.001, south: 41, east: -87.999, west: -88 }, osmFeatures: [] });
  const backend = memoryBackend();
  const fingerprint = 'level';
  const calls = [];
  const exportChunk = async (ctd, _c, o) => {
    calls.push(o.levelName);
    if (failAt && calls.length === failAt) throw new Error('the machine stopped');
    const z = new JSZip(); z.file(`levels/${o.levelName}/info.json`, '{}');
    const n = ctd.width;
    return { blob: await z.generateAsync({ type: 'uint8array' }), report: 'r', finalHeights: ctd.heightMap.map((h) => h - ctd.minHeight), finalLayers: new Uint8Array(n * n), finalMaterialNames: ['grass'], finalMinHeight: ctd.minHeight, finalRoads: [] };
  };
  const run = async (td) => {
    const files = new Map();
    await exportSquareInChunks({
      JSZip, td, center: { lat: 41.0005, lng: -87.9995 }, levelName: 'lvl', exportChunk, core: 32, margin: 8,
      options: { includeWater: false, baseTexture: 'none' }, work: createChunkWork(backend, { fingerprint }), releaseMap: true,
      sink: { put: async (p, d) => { files.set(p, d); }, has: (p) => files.has(p) },
    });
    return files;
  };
  let failAt = 3;
  await assert.rejects(run(mkTd()), /the machine stopped/);
  assert.equal(calls.length, 3);
  const firstTwo = calls.slice(0, 2);
  // (the third and fourth chunks' inputs still on disk; the first two's dropped once their results were kept)
  assert.ok(backend.files.has('out_0_0/meta.json') || [...backend.files.keys()].some((k) => k.startsWith('out_')));
  calls.length = 0; failAt = 0;
  const td = mkTd();
  const files = await run(td);
  assert.equal(calls.length, 2, `exported again: ${calls.join(', ')}`);
  assert.ok(!calls.some((c) => firstTwo.includes(c)));
  assert.ok(files.has('levels/lvl/art/terrains/terrain.ter'));
  // (every chunk was cut before the first export, so the map's heights could go)
  assert.equal(td.heightMap, null);
});

test('a second export of the same level takes the store over; the first stops at its next write', async () => {
  const b = memoryBackend();
  const first = createChunkWork(b, { fingerprint: 'same' });
  await first.open();
  await first.putInput('0_0', { heightMap: new Float32Array(1) });
  const second = createChunkWork(b, { fingerprint: 'same' });
  await second.open();
  await assert.rejects(first.putResult('0_0', { zip: new Uint8Array(1) }, new Set(['0_0'])), { name: 'ChunkStoreTakenError' });
  await first.clear();
  assert.equal(await second.hasInput('0_0'), true);
  await second.putResult('0_0', { zip: new Uint8Array(1) }, new Set(['0_0']));
});
