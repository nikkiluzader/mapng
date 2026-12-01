// The texture pack's download and store (services/buildingTexturePackStore.js) and its worker route.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { ensureTexturePack, openTexturePack, texturePackState, textureQuality } from '../services/buildingTexturePackStore.js';
import { buildingTextureKey, handleBuildingTextures } from '../worker/buildingTextures.js';

const sha = (b) => createHash('sha256').update(b).digest('hex');
const A = new Uint8Array([1, 2, 3]); const B = new Uint8Array([4, 5, 6, 7]);
const manifest = (version, extra = {}) => ({ version, quality: '1k', sets: { S1: { kind: 'wall', family: 'brick', files: [{ name: 'S1_b.color.dds', material: 'S1_b.color.png', map: 'Color', size: 3, sha256: sha(A) }] }, ...extra } });
const server = (m, files, log) => async (url) => {
  log.push(String(url));
  if (/\/api\/building-textures\/1k$/.test(url)) return new Response(JSON.stringify(m));
  const h = /file\/([0-9a-f]{64})$/.exec(url)?.[1]; const b = files[h];
  return b ? new Response(b) : new Response('no', { status: 404 });
};

test('the pack is downloaded once, opened without a download, and a new version fetches only what changed', async () => {
  assert.equal(await openTexturePack('1k'), null, 'nothing kept yet');
  const log = [];
  const first = await ensureTexturePack('1k', { fetchImpl: server(manifest('v1'), { [sha(A)]: A }, log) });
  assert.deepEqual([first.downloaded, first.files, first.version], [1, 1, 'v1']);
  const pack = await openTexturePack('1k');
  assert.equal(pack.version, 'v1'); assert.deepEqual([...(await pack.getFile('S1_b.color.dds'))], [1, 2, 3]); assert.equal(await pack.getFile('nope.dds'), null);
  assert.deepEqual(await texturePackState('1k'), { version: 'v1', sets: 1 }); assert.equal(await texturePackState('2k'), null);
  const log2 = [];
  const m2 = manifest('v2', { S2: { kind: 'roof', family: 'slate', files: [{ name: 'S2_b.color.dds', material: 'S2_b.color.png', map: 'Color', size: 4, sha256: sha(B) }] } });
  const second = await ensureTexturePack('1k', { fetchImpl: server(m2, { [sha(A)]: A, [sha(B)]: B }, log2) });
  assert.equal(second.downloaded, 1); assert.equal(log2.filter((u) => u.includes('/file/')).length, 1, 'only the new file');
  assert.equal((await openTexturePack('1k')).version, 'v2');
});

test('a damaged file fails the download and leaves the kept pack as it was', async () => {
  const C = new Uint8Array([9, 9]);
  const m3 = manifest('v3', { S3: { kind: 'wall', family: 'stone', files: [{ name: 'S3_b.color.dds', material: 'S3_b.color.png', map: 'Color', size: 2, sha256: sha(C) }] } });
  await assert.rejects(ensureTexturePack('1k', { fetchImpl: server(m3, { [sha(A)]: A, [sha(C)]: new Uint8Array([0, 0]) }, []) }), /damaged/);
  assert.equal((await openTexturePack('1k')).version, 'v2');
  assert.equal(textureQuality('4k'), null); assert.equal(textureQuality('2k'), '2k');
});

test('the worker serves a quality\'s manifest and files by hash, and nothing else under the prefix', async () => {
  const h = 'a'.repeat(64);
  assert.equal(buildingTextureKey('/api/building-textures/1k'), 'building-textures/1k/manifest.json');
  assert.equal(buildingTextureKey(`/api/building-textures/file/${h}`), `building-textures/files/${h}`);
  for (const bad of ['/api/building-textures/4k', '/api/building-textures/file/../x', `/api/building-textures/file/${h}x`, '/api/building-textures/1k/manifest.json', '/api/building-textures/']) assert.equal(buildingTextureKey(bad), null, bad);
  const env = { OSM_TILES: { get: async (k) => (k === `building-textures/files/${h}` ? { body: 'x', size: 1, httpEtag: '"e"' } : null) } };
  const ok = await handleBuildingTextures(new Request(`https://x/api/building-textures/file/${h}`), new URL(`https://x/api/building-textures/file/${h}`), env);
  assert.equal(ok.status, 200); assert.match(ok.headers.get('Cache-Control'), /immutable/);
  assert.equal((await handleBuildingTextures(new Request('https://x/api/building-textures/2k'), new URL('https://x/api/building-textures/2k'), env)).status, 404);
  assert.equal((await handleBuildingTextures(new Request(`https://x/api/building-textures/file/${h}`, { method: 'POST' }), new URL(`https://x/api/building-textures/file/${h}`), env)).status, 405);
});

test('the data step is wanted for the texture pack alone, and not when buildings are off or the choice is off', async () => {
  const { exportDataNeeds } = await import('../services/exportData.js');
  const td = { bounds: { north: 1, south: 0, east: 1, west: 0 }, width: 512, height: 512, osmFeatures: [] };
  const base = { includeBackdrop: false, roadType: 'none' };
  assert.equal(exportDataNeeds(td, { ...base, buildingTextures: 'off' }), null);
  assert.equal(exportDataNeeds(td, { ...base, buildingTextures: '1k', includeBuildings: false }), null);
  const n = exportDataNeeds(td, { ...base, buildingTextures: '1k', includeBuildings: true });
  assert.equal(n.textures, '1k'); assert.ok(n.key.includes('|1k|'));
  assert.notEqual(exportDataNeeds(td, { ...base, buildingTextures: '2k' }).key, n.key, 'another quality is another data step');
});

test('a file that fails once is tried again; what was kept before a failed download stays for the next', async () => {
  globalThis.__MAPNG_NO_RETRY_PAUSE = true;
  const D = new Uint8Array([7, 7, 7]); const E = new Uint8Array([8, 8]);
  const m = { version: 'v9', quality: '2k', sets: { A: { kind: 'wall', family: 'brick', files: [{ name: 'A.dds', material: 'A.png', map: 'Color', size: 3, sha256: sha(D) }, { name: 'B.dds', material: 'B.png', map: 'NormalGL', size: 2, sha256: sha(E) }] } } };
  let fails = 1; let calls = 0;
  const flaky = async (url) => {
    if (/\/2k$/.test(url)) return new Response(JSON.stringify(m));
    calls++; if (url.endsWith(sha(E)) && fails-- > 0) throw new Error('net::ERR_NETWORK_CHANGED');
    return new Response(url.endsWith(sha(D)) ? D : E);
  };
  const r = await ensureTexturePack('2k', { fetchImpl: flaky });
  assert.equal(r.downloaded, 2); assert.equal(calls, 3, 'the failed file once more');
  assert.deepEqual([...(await (await openTexturePack('2k')).getFile('B.dds'))], [8, 8]);
  // always failing: the download fails, and the next one asks only for what is missing
  const F = new Uint8Array([5]); const m2 = { ...m, version: 'v10', sets: { ...m.sets, C: { kind: 'roof', family: 'slate', files: [{ name: 'C.dds', material: 'C.png', map: 'Color', size: 1, sha256: sha(F) }] } } };
  await assert.rejects(ensureTexturePack('2k', { fetchImpl: async (url) => (/\/2k$/.test(url) ? new Response(JSON.stringify(m2)) : Promise.reject(new Error('offline'))) }), /offline/);
  assert.equal((await openTexturePack('2k')).version, 'v9');
  delete globalThis.__MAPNG_NO_RETRY_PAUSE;
});
