import test from 'node:test';
import assert from 'node:assert/strict';
import { chunkWaves, chunksTouch, chunkPoolSize, waveOf } from '../services/chunkWaves.js';
import { squareChunkLayout } from '../services/chunkLayout.js';

test('four waves: no two chunks of a wave touch, every chunk is in one wave, a 2 x 2 map keeps its order', () => {
  for (const W of [4096, 8192, 16384]) {
    const layout = squareChunkLayout(W);
    const waves = chunkWaves(layout);
    assert.equal(waves.flat().length, layout.length);
    assert.equal(new Set(waves.flat().map((c) => c.key)).size, layout.length);
    for (const w of waves) for (const p of w) for (const q of w) if (p !== q) assert.equal(chunksTouch(p, q), false, `${W}: ${p.key} and ${q.key} in one wave touch`);
  }
  assert.deepEqual(chunkWaves(squareChunkLayout(4096)).flat().map((c) => c.key), ['0_0', '1_0', '0_1', '1_1']);
  assert.deepEqual(chunkWaves(squareChunkLayout(8192)).map((w) => w.length), [4, 4, 4, 4]);
  assert.deepEqual(chunkWaves(squareChunkLayout(16384)).map((w) => w.length), [16, 16, 16, 16]);
  assert.equal(waveOf({ a: 3, b: 2 }), 1);
});

test('a layout without columns and rows is one chunk at a time, in its order', () => {
  const free = [{ key: 'p', x0: 0, y0: 0, size: 10 }, { key: 'q', x0: 5, y0: 0, size: 10 }];
  assert.deepEqual(chunkWaves(free).map((w) => w.map((c) => c.key)), [['p'], ['q']]);
});

test('the pool: what memory holds, capped by cores, the wave and the setting; never under one', () => {
  const GB = 2 ** 30;
  assert.equal(chunkPoolSize({ freeBytes: 64 * GB, cores: 32 }).n, 8);
  assert.equal(chunkPoolSize({ freeBytes: 64 * GB, cores: 32 }).why, 'cores');
  assert.equal(chunkPoolSize({ freeBytes: 20 * GB, cores: 32 }).n, 2);
  assert.equal(chunkPoolSize({ freeBytes: 20 * GB, cores: 32 }).why, 'memory');
  assert.equal(chunkPoolSize({ freeBytes: 4 * GB, cores: 32 }).n, 1);
  assert.equal(chunkPoolSize({ freeBytes: 64 * GB, cores: 32, most: 3 }).n, 3);
  assert.equal(chunkPoolSize({ freeBytes: 64 * GB, cores: 32, waveMost: 1 }).n, 1);
  assert.equal(chunkPoolSize({ freeBytes: NaN, cores: 32 }).n, 1);
});
