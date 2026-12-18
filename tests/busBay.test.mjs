import test from 'node:test';
import assert from 'node:assert/strict';
import { offsetNodes } from '../services/beamngWidthTapers.js';

// A bus bay mapped as a lane that opens from 0 and closes to 0 beside a two-way road (thecoachtoma, Kaunas
// Draugystės g., Discord 2026-12-17). The road's drawn middle runs at a slant over the two short pieces. Before: each
// piece's end was carried on along that slant, taking every lane line sideways (a hook at both ends of each piece),
// and the game folded the road's edge at the joint and left a wedge of ground showing across the road.
const bay = async () => {
  const { generateDecalRoads } = await import('../services/beamngDecalRoads.js');
  const N = 512; const size = 1000; const sq = size / (N - 1); const deg = size / 111320;
  const ll = (x, y) => ({ lat: (y / size) * deg, lng: (x / size) * deg });
  const K = { highway: 'secondary', name: 'Bus bay K', 'placement:forward': 'left_of:1', 'width:lanes:backward': '3|3' };
  const B = { ...K, lanes: '5', 'lanes:forward': '3' };
  const features = [
    ['1', [[-80, 0], [-60, 0], [-40, 0], [-20, 0]], { ...K, lanes: '4', 'width:lanes:forward': '3|3' }],
    ['2', [[-20, 0], [-12, 0]], { ...B, 'width:lanes:forward:start': '3|3|0', 'width:lanes:forward:end': '3|3|2.4' }],
    ['3', [[-12, 0], [-2, 0], [8, 0]], { ...B, 'width:lanes:forward': '3|3|2.4' }],
    ['4', [[8, 0], [12, 0]], { ...B, 'width:lanes:forward:start': '3|3|2.4', 'width:lanes:forward:end': '3|3|0' }],
    ['5', [[12, 0], [30, 0], [50, 0], [70, 0]], { ...K, lanes: '4', 'width:lanes:forward': '3|3' }],
  ];
  const log = console.log; console.log = () => {};
  let groups;
  try {
    groups = generateDecalRoads({
      width: N, height: N, minHeight: 20, maxHeight: 21, heightMap: new Float32Array(N * N).fill(20),
      bounds: { south: -deg / 2, north: deg / 2, west: -deg / 2, east: deg / 2 },
      roadRules: { countryCode: 'LT', region: 'Europe' },
      osmFeatures: features.map(([id, pts, tags]) => ({ id, type: 'road', geometry: pts.map(([x, y]) => ll(x, y)), tags })),
    }, sq);
  } finally { console.log = log; }
  // (the five pieces in mapped order, each with its asphalt and its lines)
  return groups.map((g) => {
    const items = g.__items.filter((d) => d && d.nodes);
    return { base: items.find((d) => /_b$/.test(d.name)), lines: items.filter((d) => /^m_line/.test(d.material)), ai: items.find((d) => /_ai$/.test(d.name)) };
  });
};

test('a bus bay: the lane lines of the opening and closing pieces stop at the joints and meet their neighbours there', async () => {
  const p = await bay();
  assert.equal(p.length, 5);
  const ends = (piece) => piece.lines.flatMap((l) => [l.nodes[0], l.nodes[l.nodes.length - 1]]);
  for (const [i, x0, x1] of [[1, -20.04, -12.02], [3, 8.02, 12.02]]) {
    assert.ok(p[i].lines.length >= 6, `piece ${i + 1}: ${p[i].lines.length} lines`);
    const near = [...ends(p[i - 1]), ...ends(p[i + 1])];
    for (const l of [...p[i].lines, p[i].ai]) {
      for (const n of l.nodes) assert.ok(n[0] > x0 - 0.1 && n[0] < x1 + 0.1, `${l.name}: a node at x ${n[0].toFixed(2)}, past the joint`);
    }
    for (const l of p[i].lines) {
      for (const n of [l.nodes[0], l.nodes[l.nodes.length - 1]]) {
        const d = Math.min(...near.map((q) => Math.hypot(q[0] - n[0], q[1] - n[1])));
        assert.ok(d < 0.05, `${l.name}: its end at (${n[0].toFixed(2)}, ${n[1].toFixed(2)}) is ${d.toFixed(2)} m from the next piece's line`);
      }
    }
  }
});

test('a bus bay: the asphalt of the slanted pieces runs on over the next piece, straight along the road, with no short step before it', async () => {
  const p = await bay();
  for (const [i, x0, x1] of [[1, -20.04, -12.02], [3, 8.02, 12.02]]) {
    const n = p[i].base.nodes; const first = n[0]; const last = n[n.length - 1];
    const a = n.find((q) => Math.abs(q[0] - x0) < 0.05); const b = n.find((q) => Math.abs(q[0] - x1) < 0.05);
    assert.ok(a && b, 'the joints keep their nodes');
    assert.ok(x0 - first[0] >= 1.5 && x0 - first[0] <= 4.01, `piece ${i + 1} starts ${(x0 - first[0]).toFixed(2)} m before its joint`);
    assert.ok(last[0] - x1 >= 1.5 && last[0] - x1 <= 4.01, `piece ${i + 1} ends ${(last[0] - x1).toFixed(2)} m past its joint`);
    // (carried on along the mapped line: no sideways move, the width of the joint)
    assert.ok(Math.abs(first[1] - a[1]) < 0.01 && Math.abs(last[1] - b[1]) < 0.01, 'carried straight on');
    assert.equal(first[3], a[3]); assert.equal(last[3], b[3]);
    // (no node close inside either joint: the game folds the edge over a short step before the turn)
    for (const q of n) {
      if (q === a || q === b || q === first || q === last) continue;
      assert.ok(q[0] - x0 >= 1.5 && x1 - q[0] >= 1.5, `a node at x ${q[0].toFixed(2)}, ${Math.min(q[0] - x0, x1 - q[0]).toFixed(2)} m from a joint`);
    }
  }
  // the plain pieces beside them are as they were: they end at the joints
  assert.ok(Math.abs(p[0].base.nodes.at(-1)[0] - -20.04) < 0.05);
  assert.ok(Math.abs(p[2].base.nodes[0][0] - -12.02) < 0.05 && Math.abs(p[2].base.nodes.at(-1)[0] - 8.02) < 0.05);
  assert.ok(Math.abs(p[4].base.nodes[0][0] - 12.02) < 0.05);
});

test('a line is laid across the mapped line where a node carries it, not across the drawn middle', () => {
  // the drawn middle slants 1.2 m over 8 m; the road itself runs along x
  const across = [0, 1];
  const nodes = [[0, 0, 0], [4, 0.6, 0], [8, 1.2, 0]].map((n) => Object.assign(n, { across }));
  const out = offsetNodes(nodes, 3, 0.15);
  out.forEach((q, k) => { assert.ok(Math.abs(q[0] - nodes[k][0]) < 1e-9, `x kept at node ${k}`); assert.ok(Math.abs(q[1] - (nodes[k][1] + 3)) < 1e-9); });
  // without it, as before: across the drawn direction
  const plain = offsetNodes([[0, 0, 0], [4, 0.6, 0], [8, 1.2, 0]], 3, 0.15);
  assert.ok(plain[0][0] < -0.4);
});
