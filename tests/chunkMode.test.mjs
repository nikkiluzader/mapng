import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInChunks, chunkMode } from '../services/chunkLayout.js';
import { estimateLevelWeight } from '../services/levelWeight.js';

test('Setup > Build big maps in chunks: automatic by size and place, always, never', () => {
  // (one chunk's size or less: never in chunks, whatever is chosen)
  for (const m of ['auto', 'always', 'never']) for (const desktop of [true, false]) assert.equal(buildInChunks(2048, m, { desktop }), false);
  // automatic: one piece up to 4096 in the desktop app, chunks above; in the browser chunks over 2048
  assert.equal(buildInChunks(4096, 'auto', { desktop: true }), false);
  assert.equal(buildInChunks(8192, 'auto', { desktop: true }), true);
  assert.equal(buildInChunks(4096, 'auto', { desktop: false }), true);
  assert.equal(buildInChunks(4096, 'always', { desktop: true }), true);
  assert.equal(buildInChunks(16384, 'never', { desktop: false }), false);
  // (anything else reads as automatic)
  assert.equal(chunkMode('sometimes'), 'auto'); assert.equal(buildInChunks(4096, undefined, { desktop: true }), false);
});

test('a map built as one grid has one map\'s building cap, in chunks the cap per chunk', () => {
  const p = { terrainPx: 4096, buildings: 70000, safeCaps: true, includeBuildings: true };
  assert.equal(estimateLevelWeight({ ...p, inChunks: true }).builtBuildings, 70000);   // 4 chunks x 20,000
  assert.equal(estimateLevelWeight({ ...p, inChunks: false }).builtBuildings, 20000);
});
