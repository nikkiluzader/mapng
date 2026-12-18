import test from 'node:test';
import assert from 'node:assert/strict';

// thecoachtoma, Kaunas, Pramonės pr. at VI forto žiedas (Discord 2026-12-17): every way mapped along a lane edge
// (placement), links forking off each other beside a traffic island.
const build = async (features) => {
  const { generateDecalRoads } = await import('../services/beamngDecalRoads.js');
  const N = 512; const size = 1000; const sq = size / (N - 1); const deg = size / 111320;
  const ll = (x, y) => ({ lat: (y / size) * deg, lng: (x / size) * deg });
  const log = console.log; const lines = []; console.log = (...a) => lines.push(a.join(' '));
  let groups;
  try {
    groups = generateDecalRoads({
      width: N, height: N, minHeight: 20, maxHeight: 21, heightMap: new Float32Array(N * N).fill(20),
      bounds: { south: -deg / 2, north: deg / 2, west: -deg / 2, east: deg / 2 },
      roadRules: { countryCode: 'LT', region: 'Europe' },
      osmFeatures: features.map(([id, pts, tags]) => ({ id, type: 'road', geometry: pts.map(([x, y]) => ll(x, y)), tags })),
    }, sq);
  } finally { console.log = log; }
  const base = (name) => groups.flatMap((g) => g.__items || []).filter((d) => d?.nodes && /_b$/.test(d.name) && d.name.includes(name));
  return { base, lines };
};

test('a link with a mapped placement leaving a wide road at its end stays beside its own line', async () => {
  const P = { oneway: 'yes', placement: 'left_of:1' };
  const { base, lines } = await build([
    // a five-lane two-way road east of the node, its line between the directions
    ['1', [[0, 0], [20, 0], [40, 0], [60, 0]], { highway: 'primary', name: 'Trunk', lanes: '5', 'lanes:forward': '2', 'lanes:backward': '3', 'placement:forward': 'left_of:1', 'width:lanes:forward': '3.6|3.6', 'width:lanes:backward': '3.6|3.6|3.6' }],
    // two lanes arriving from the south-west (their lanes south of their line), one lane leaving west (north of its line)
    ['2', [[-45, -22], [-30, -10], [-15, -3], [0, 0]], { ...P, highway: 'primary_link', name: 'Arriving', lanes: '2', 'width:lanes': '3.6|3.6' }],
    ['3', [[0, 0], [-15, 1], [-30, 5], [-45, 12]], { ...P, highway: 'primary_link', name: 'Leaving', lanes: '1', 'width:lanes': '3.6' }],
  ]);
  const leaving = base('Leaving'); assert.equal(leaving.length, 1);
  // (it heads west: its lane lies north of its line, its middle 1.8 m north of the node. Guessed onto the road's
  // far edge it started 5.4 m south of the node, across the two lanes arriving)
  const first = leaving[0].nodes.reduce((a, b) => (b[0] > a[0] ? b : a));
  assert.ok(first[1] > 1.2 && first[1] < 2.6, `the leaving link's middle at the node: y ${first[1].toFixed(2)}`);
  for (const n of leaving[0].nodes) assert.ok(n[1] > 1, `a node at (${n[0].toFixed(1)}, ${n[1].toFixed(1)}), south of its lane`);
  // the wide road keeps its mapped width to its end (not narrowed to the two links)
  const trunk = base('Trunk')[0]; const tEnd = trunk.nodes.reduce((a, b) => (b[0] < a[0] ? b : a));
  assert.ok(tEnd[3] > 17.5, `the trunk at the node: ${tEnd[3].toFixed(1)} m wide`);
  assert.ok(lines.some((l) => /Slip roads merging into a wider road: .*[1-9]\d* with their place across the lanes mapped/.test(l)), 'logged');
});

test('a placed one-way road bending at a node where a link leaves it: its end carried past the node', async () => {
  const P = { oneway: 'yes', placement: 'left_of:1', lanes: '1', 'width:lanes': '3.6' };
  const { base, lines } = await build([
    // the ring: straight to (0, 0), then 36 degrees to the left; cut there by the link leaving 10 degrees to the left
    ['1', [[-60, 0], [-40, 0], [-20, 0], [0, 0], [16.2, 11.8], [32.4, 23.5], [48.5, 35.3]], { ...P, highway: 'primary', junction: 'roundabout', name: 'Ring' }],
    ['2', [[0, 0], [19.7, 3.5], [39.4, 6.9]], { ...P, highway: 'primary_link', name: 'Exit' }],
  ]);
  const ring = base('Ring'); assert.equal(ring.length, 2, 'the ring in two pieces');
  const before = ring.find((d) => d.nodes[0][0] < -50); const after = ring.find((d) => d !== before);
  // (its drawn middle at the node: 1.8 m right of the line; carried on past it, straight)
  const last = before.nodes.at(-1); const joint = before.nodes.at(-2);
  assert.ok(Math.abs(joint[0]) < 0.1 && Math.abs(joint[1] + 1.8) < 0.1, `the joint node at (${joint[0].toFixed(2)}, ${joint[1].toFixed(2)})`);
  assert.ok(last[0] > 0.8 && Math.abs(last[1] + 1.8) < 0.1, `carried on to (${last[0].toFixed(2)}, ${last[1].toFixed(2)})`);
  // (and the piece after the bend back over it)
  const f = after.nodes[0]; const s = after.nodes[1];
  assert.ok(Math.hypot(f[0] - s[0], f[1] - s[1]) > 0.8 && f[0] < s[0], 'the next piece starts before the node');
  assert.ok(lines.some((l) => /Placement, forks: [1-9]/.test(l)), 'logged');
});

test('the checks read a piece to its joint, not to its end carried on over the next piece', async () => {
  const { roadLinesFromDecals } = await import('../services/structures/metrics.js');
  const lap = [44, 0, 20, 7]; lap.lap = true;
  const cn = [[0, 0, 20, 7], [20, 0, 20, 7], [40, 0, 20, 7], lap];
  const groups = [{ __items: [{ name: 'road_1_b', __owner: 5, nodes: cn.map((n) => [...n]) }] }];
  groups.carriageways = [{ owner: 5, nodes: cn, half: 3.5 }];
  const lines = roadLinesFromDecals(groups);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].nodes.length, 3, 'the lapped end left out');
  assert.equal(lines[0].nodes.at(-1)[0], 40);
});
