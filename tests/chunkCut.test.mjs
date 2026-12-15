// exportBeamNGLevel.js cutNodesTo: a chunk's lines cut exactly at its core's edge.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cutNodesTo } from '../services/beamngLevelFiles.js';

const owns = (x) => x < 100;
test('a road across the edge ends exactly on it, its height carried', () => {
  const p = cutNodesTo([[0, 0, 10, 6], [80, 0, 12, 6], [140, 0, 15, 6]], owns);
  assert.equal(p.length, 1); const last = p[0].at(-1);
  assert.ok(Math.abs(last[0] - 100) < 0.01, `${last[0]}`); assert.ok(Math.abs(last[2] - 13) < 0.01, `z ${last[2]}`); assert.equal(last[3], 6);
});
test('in, out, in: two pieces; wholly outside: none', () => {
  assert.equal(cutNodesTo([[0, 0, 0], [150, 0, 0], [150, 50, 0], [0, 50, 0]], owns).length, 2);
  assert.equal(cutNodesTo([[120, 0, 0], [150, 0, 0]], owns).length, 0);
});

// thecoachtoma, Discord 2026-12-14: "rows of grey triangles" across a carriageway, a road's surface drawn as slivers.
test('the line\'s own node right beside the cut is left out: no step of centimetres at a seam', () => {
  // a node 0.36 m inside the edge, as on Savanoriu pr.
  const [a] = cutNodesTo([[90, 0, 0, 10], [98, 0, 0, 10], [99.64, 0, 0, 10], [102, 0, 0, 10], [110, 0, 0, 10]], owns);
  assert.deepEqual(a.map((n) => Math.round(n[0] * 100) / 100), [90, 98, 100]);
  const [b] = cutNodesTo([[90, 0, 0, 10], [99.64, 0, 0, 10], [102, 0, 0, 10], [110, 0, 0, 10]].reverse(), owns);
  assert.deepEqual(b.map((n) => Math.round(n[0] * 100) / 100), [100, 90]);
  // every step of every piece at least a metre, the far ends kept
  const steps = (p) => p.slice(1).map((n, i) => Math.hypot(n[0] - p[i][0], n[1] - p[i][1]));
  for (const p of [a, b]) assert.ok(Math.min(...steps(p)) >= 1, `${steps(p)}`);
  // a piece of two nodes keeps both; a node a metre or more inside stays
  assert.equal(cutNodesTo([[99.7, 0, 0], [105, 0, 0]], owns)[0].length, 2);
  assert.equal(cutNodesTo([[90, 0, 0], [98.5, 0, 0], [105, 0, 0]], owns)[0].length, 3);
});
