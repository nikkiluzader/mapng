// Chunks made several at a time (services/chunkGuest.js): a helper that opens the chunk store as a guest makes the
// same chunk the level's own process would.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createChunkWork } from '../services/chunkWork.js';
import { notPlain, openChunkGuest } from '../services/chunkGuest.js';
import { planLevelTunnels } from '../services/levelTunnelPlan.js';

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

test('what plain data cannot carry is named', () => {
  assert.equal(notPlain({ a: 1, b: [1, 'x', null], c: { d: new Float32Array(2) } }), null);
  assert.equal(notPlain({ a: { fn: () => 1 } }, 'opt'), 'opt.a.fn');
  assert.equal(notPlain({ m: new Map() }, 'opt'), 'opt.m');
  assert.equal(notPlain([1, { b: new Blob(['x']) }], 'list'), 'list[1].b');
});

test('a level made four chunks at a time by helpers is the level made one at a time, file for file', async () => {
  const { installBrowserShims } = await import('../desktop/runner/browserShims.mjs');
  installBrowserShims({ assetsDir: path.resolve('public'), apiOrigin: 'https://mapng.com' });
  const { default: JSZip } = await import('jszip');
  const { exportSquareInChunks } = await import('../services/squareChunks.js');
  const W = 128;
  const heightMap = new Float32Array(W * W); for (let i = 0; i < heightMap.length; i++) heightMap[i] = 100 + (i % W) * 0.1 + Math.floor(i / W) * 0.05;
  const k = 1 / 111320;
  const features = [
    { id: '1', type: 'road', tags: { tunnel: 'yes', highway: 'primary' }, geometry: [{ lat: 41.0001, lng: -87.9999 }, { lat: 41.0001, lng: -87.9999 + 300 * k }] },
    { id: '2', type: 'road', tags: { highway: 'residential', name: 'A' }, geometry: [{ lat: 41.0002, lng: -87.9998 }, { lat: 41.0003, lng: -87.9997 }] },
  ];
  const mkTd = () => ({ width: W, height: W, heightMap: heightMap.slice(), minHeight: 100, maxHeight: 119.1, bounds: { north: 41.001, south: 41, east: -87.999, west: -88 }, osmFeatures: features, note: { kept: [1, 2, 3] } });
  const mkPlan = () => {
    const plan = planLevelTunnels(features, { center: { lat: 41.0005, lng: -87.9995 }, groundAt: () => 100 });
    plan.setVerdicts({ built: [{ ids: ['1'], kind: 'bored', line: [{ lat: 41.0001, lng: -87.9999, z: 90 }, { lat: 41.0001, lng: -87.9999 + 300 * k, z: 91 }] }] });
    return plan;
  };
  // (an export whose result follows everything a chunk is handed: its own ground, its seam with the finished
  // neighbours, their roads, the level's plans and the map data)
  const made = [];
  const exportChunk = async (ctd, _c, o) => {
    made.push(o.levelName);
    const n = ctd.width; const h = new Float32Array(n * n);
    for (let i = 0; i < h.length; i++) {
      const own = ctd.heightMap[i] - ctd.minHeight;
      const w = o.seamBlend ? o.seamBlend.weight[i] : 0;
      h[i] = w > 0 ? own * (1 - w) + o.seamBlend.target[i] * w + 0.25 : own;
    }
    const v = o.levelTunnels?.verdictForWays(['1']);
    const seen = { features: ctd.osmFeatures.length, note: ctd.note, tunnel: v ? `${v.built}:${v.kind}` : 'none', z: o.levelTunnels?.solvedZForWays(['1'], 41.0001, -87.9999 + 150 * k) ?? null, seamRoads: !!o.seamRoads, water: o.levelWater ?? null, core: o.chunkCore, biome: o.biomeId };
    const z = new JSZip(); z.file(`levels/${o.levelName}/info.json`, '{}'); z.file(`levels/${o.levelName}/seen.json`, JSON.stringify(seen));
    return { blob: await z.generateAsync({ type: 'uint8array' }), report: JSON.stringify(seen), finalHeights: h, finalLayers: new Uint8Array(n * n), finalMaterialNames: ['grass'], finalMinHeight: ctd.minHeight, finalRoads: [{ wayId: '2', tunnel: null, x: new Float64Array([1, 2, 3]), y: new Float64Array([4, 5, 6]), z: new Float64Array([7, 8, 9]) }] };
  };
  const run = async (pool, backend) => {
    const files = new Map(); const lines = [];
    await exportSquareInChunks({
      JSZip, td: mkTd(), center: { lat: 41.0005, lng: -87.9995 }, levelName: 'lvl', exportChunk, core: 32, margin: 8,
      options: { includeWater: false, baseTexture: 'none', biomeId: 'temperate', levelTunnels: mkPlan(), onProgress: () => {} },
      work: createChunkWork(backend, { fingerprint: 'level' }), releaseMap: true, pool,
      sink: { put: async (p, d) => { files.set(p, d); }, has: (p) => files.has(p) }, log: (m) => lines.push(m),
    });
    return { files, lines };
  };
  const one = await run(null, memoryBackend());
  assert.equal(made.length, 16);
  // the helpers: each opens the same store as a guest
  made.length = 0;
  const backend = memoryBackend(); let atOnce = 0; let most = 0; const viaPool = [];
  const pool = {
    size: ({ waveMost }) => Math.min(4, waveMost),
    async run(key) {
      atOnce++; most = Math.max(most, atOnce);
      try { const guest = await openChunkGuest({ backend, exportChunk }); await guest.run(key); viaPool.push(key); } finally { atOnce--; }
    },
  };
  const many = await run(pool, backend);
  assert.equal(viaPool.length, 16, many.lines.filter((l) => /helper/.test(l)).join(' | '));
  assert.equal(made.length, 16, 'each chunk exported once');
  assert.ok(most > 1, 'several at a time');
  assert.deepEqual([...many.files.keys()].sort(), [...one.files.keys()].sort());
  const bytes = async (v) => (typeof v === 'string' ? Buffer.from(v) : v?.arrayBuffer ? Buffer.from(await v.arrayBuffer()) : Buffer.from(v.buffer ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : v));
  for (const [p, d] of one.files) {
    // (the level's own report names how the chunks were made; every other file is the same)
    if (/export_report\.(md|json)$/.test(p)) continue;
    assert.ok(Buffer.compare(await bytes(d), await bytes(many.files.get(p))) === 0, `${p} differs`);
  }
  assert.match(String(one.files.get('levels/lvl/reports/chunk_1_1.md')), /"tunnel":"true:bored"/);
  assert.match(String(many.files.get('levels/lvl/reports/chunk_1_1.md')), /"tunnel":"true:bored"/);
});

test('a helper that fails stops the level with the chunk named', async () => {
  const { installBrowserShims } = await import('../desktop/runner/browserShims.mjs');
  installBrowserShims({ assetsDir: path.resolve('public'), apiOrigin: 'https://mapng.com' });
  const { default: JSZip } = await import('jszip');
  const { exportSquareInChunks } = await import('../services/squareChunks.js');
  const W = 128; const heightMap = new Float32Array(W * W).fill(100);
  let stopped = false;
  const pool = { size: () => 2, async run(key) { if (key === '2_0') throw new Error('out of memory'); }, async stop() { stopped = true; } };
  await assert.rejects(exportSquareInChunks({
    JSZip, td: { width: W, height: W, heightMap, minHeight: 100, maxHeight: 100, bounds: { north: 41.001, south: 41, east: -87.999, west: -88 }, osmFeatures: [] },
    center: { lat: 41.0005, lng: -87.9995 }, levelName: 'lvl', exportChunk: async () => { throw new Error('not here'); }, core: 32, margin: 8,
    options: { includeWater: false, baseTexture: 'none' }, work: createChunkWork(memoryBackend(), { fingerprint: 'level' }), pool,
    sink: { put: async () => {}, has: () => false },
  }), /Chunk 2_0 \(3 of 16\), exporting it in a helper process: out of memory/);
  assert.equal(stopped, true);
});
