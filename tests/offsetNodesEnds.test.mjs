import test from 'node:test';
import assert from 'node:assert/strict';
import { offsetNodes } from '../services/beamngWidthTapers.js';
import { resampleGeometryToSpacing } from '../services/beamngRoadNodes.js';

// A road piece whose line ends in two nodes 7 cm apart, the last a hair BEHIND the one before (its end moved onto the
// joint with the next piece). Every line laid beside it must stay on its own side to the end.
// (thecoachtoma, Discord 2026-12-13/14, Kaunas Savanorių pr.: edge lines running across all the lanes, "knots")
test('a line laid beside a road stays on its side where the road ends in two nodes a few cm apart', () => {
  const nodes = []; for (let k = 0; k <= 8; k++) nodes.push([k * 2, 0, 0]);
  nodes.push([15.93, 0.01, 0]);   // 7 cm back from the node at 16 m
  for (const off of [11.7, 3.7, -11.7]) {
    const out = offsetNodes(nodes, off, 0.15);
    assert.equal(out.length, nodes.length);
    for (const q of out) assert.ok(Math.abs(q[1] - off) < 0.05, `offset ${off}: node at y ${q[1]}`);
  }
  // (and at the start, and in the middle)
  const start = offsetNodes([[0.05, 0, 0], [0, 0, 0], [2, 0, 0], [4, 0, 0]], 5, 0.15);
  for (const q of start) assert.ok(Math.abs(q[1] - 5) < 0.05);
  const mid = offsetNodes([[0, 0, 0], [2, 0, 0], [1.95, 0, 0], [4, 0, 0], [6, 0, 0]], 5, 0.15);
  for (const q of mid) assert.ok(Math.abs(q[1] - 5) < 0.05);
});

test('a plain bend is laid as before', () => {
  const out = offsetNodes([[0, 0, 0], [2, 0, 0], [4, 0, 0], [4, 2, 0], [4, 4, 0]], 1, 0.15);
  assert.deepEqual(out[0].slice(0, 2), [0, 1]);
  assert.deepEqual(out[4].slice(0, 2), [3, 4]);
});

// (where the two nodes came from: a piece 16.002 m long laid out at 2 m steps)
test('a road a whole number of steps long does not end in two nodes millimetres apart', () => {
  const m = 1 / 111320;
  for (const len of [16.002, 16.0, 15.95, 16.2]) {
    const out = resampleGeometryToSpacing([{ lat: 0, lng: 0 }, { lat: len * m, lng: 0 }], 2);
    assert.ok(Math.abs(out[out.length - 1].lat - len * m) < 1e-12, 'the exact end kept');
    for (let i = 1; i < out.length; i++) assert.ok((out[i].lat - out[i - 1].lat) / m > 0.29, `${len} m: a step of ${((out[i].lat - out[i - 1].lat) / m).toFixed(3)} m`);
  }
  // a longer last step stays its own node; a road shorter than the merge keeps both its ends
  assert.equal(resampleGeometryToSpacing([{ lat: 0, lng: 0 }, { lat: 17 * m, lng: 0 }], 2).length, 10);
  assert.equal(resampleGeometryToSpacing([{ lat: 0, lng: 0 }, { lat: 0.1 * m, lng: 0 }], 2).length, 2);
});
