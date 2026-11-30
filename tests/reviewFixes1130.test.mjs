// Fixes from the review of 2026-11-30 (the 0.3.6 / 0.3.7 work re-read) and the reports of 2026-11-25..30
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linesBytes, decalsBytes } from '../services/chunkMerge.js';
import { pictureMemoryError } from '../services/resamplerClient.js';

test('merged level files are built as bytes (no one string per file)', () => {
  const dec = new TextDecoder();
  assert.equal(dec.decode(linesBytes(['{"a":1}', '{"b":2}'])), '{"a":1}\n{"b":2}\n');
  assert.equal(linesBytes([]).length, 0);
  const d = { header: { name: 'x', version: 1 }, instances: { m1: [[0, 1, 2], [3, 4, 5]], m2: [] } };
  assert.deepEqual(JSON.parse(dec.decode(decalsBytes(d))), d);
  // (many lines: more than one part)
  const many = Array.from({ length: 300000 }, (_, i) => `{"class":"DecalRoad","name":"r${i}","nodes":[[0,0,0,5],[10,0,0,5]]}`);
  const b = linesBytes(many); assert.equal(b.length, many.reduce((n, l) => n + l.length + 1, 0));
});

test('a picture canvas without memory is said as out of memory', () => {
  const m = pictureMemoryError(16384, 16384, new Error('The object is in an invalid state.'), { inDesktopProcess: false });
  assert.match(m, /^out of memory: a map picture could not be drawn for a 16384 × 16384 map/);
  assert.match(m, /desktop app/);
});

test('seam road lookup matches a way cut into pieces by the footprint clip', async () => {
  const { seamRoadLookup } = await import('../services/chunkSeamRoads.js');
  // the neighbour saw way 4242 whole; this chunk's clip cut it and named its pieces 4242~0 and 4242~1
  const road = { wayId: '4242', tunnel: '', x: Float64Array.from([0, 10, 20]), y: Float64Array.from([0, 0, 0]), z: Float64Array.from([100, 101, 102]) };
  const lookup = seamRoadLookup([{ key: '0_0', dx: 0, dy: 0, roads: [road] }]);
  const hit = lookup.at('4242~1', 15, 0);
  assert.ok(hit, 'a piece of the same way is found');
  assert.ok(Math.abs(hit.z - 101.5) < 1e-6, `z ${hit.z}`);
  assert.equal(lookup.at('9999', 15, 0), null);
});
