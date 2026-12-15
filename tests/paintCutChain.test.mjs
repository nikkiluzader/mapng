import test from 'node:test';
import assert from 'node:assert/strict';

import { cutPaintAtOtherRoads } from '../services/beamngRoadLayers.js';
import { buildCarriagewayIndex } from '../services/roadMarkingCuts.js';

// A road along x mapped in pieces: A 0..60 m, B 60..68, C 68..78, D 78..140, 18 m wide. thecoachtoma, Discord
// 2026-12-14 (Kaunas Pramonės pr.): pieces of 8 and 10 m where the lanes change; the centre line was gone for 5 m at
// each joint, cut by the piece two joints on, whose end reaches its half width and the lines' margin back along the road.
const line = (x0, x1, y = 0) => { const n = []; for (let x = x0; x <= x1 + 1e-6; x += 2) n.push([x, y, 0, 0.12]); return n; };
const spans = [[0, 60], [60, 68], [68, 78], [78, 140]];
const scene = (extra = []) => {
  const carriageways = spans.map(([a, b], owner) => ({ owner, nodes: line(a, b).map((n) => [n[0], n[1], 0, 18]), half: 9 }));
  const drivableRoads = spans.map(([a, b]) => ({ startKey: `k${a}`, endKey: `k${b}` }));
  const ownersAtNode = new Map();
  drivableRoads.forEach((r, o) => { for (const k of [r.startKey, r.endKey]) { if (!ownersAtNode.has(k)) ownersAtNode.set(k, new Set()); ownersAtNode.get(k).add(o); } });
  for (const e of extra) { carriageways.push({ owner: drivableRoads.length, nodes: e.nodes, half: e.half }); drivableRoads.push({ startKey: e.startKey, endKey: e.endKey }); for (const k of [e.startKey, e.endKey]) { if (!ownersAtNode.has(k)) ownersAtNode.set(k, new Set()); ownersAtNode.get(k).add(drivableRoads.length - 1); } }
  const group = { __items: [] };
  const paint = spans.map(([a, b], owner) => {
    const decal = { name: `cl_${owner}`, persistentId: `p${owner}`, nodes: line(a, b) };
    Object.defineProperty(decal, '__layer', { value: 'line_center', enumerable: false });
    group.__items.push(decal);
    return { decal, group, owner };
  });
  cutPaintAtOtherRoads(paint, buildCarriagewayIndex(carriageways), drivableRoads, ownersAtNode);
  return group.__items;
};
const covered = (items) => items.reduce((m, d) => m + (d.nodes[d.nodes.length - 1][0] - d.nodes[0][0]), 0);

test('a short piece of the same road between: the piece after it does not cut the lines', () => {
  const items = scene();
  assert.equal(items.length, 4);
  assert.ok(Math.abs(covered(items) - 140) < 0.01, `the centre line runs the whole 140 m (${covered(items)} m)`);
});

test('a side road ending on the road still cuts the lines; the walk stops at that junction', () => {
  // a side street from the south ending on the road's line at x = 68: three roads at that node
  const items = scene([{ nodes: [[68, -60, 0, 6], [68, 0, 0, 6]], half: 3, startKey: 'side0', endKey: 'k68' }]);
  const gapAt = (x) => !items.some((d) => d.nodes[0][0] <= x && d.nodes[d.nodes.length - 1][0] >= x);
  assert.ok(gapAt(68), 'no line across the junction');
  assert.ok(!gapAt(20) && !gapAt(120), 'the lines away from it stay');
});
