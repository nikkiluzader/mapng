import test from 'node:test';
import assert from 'node:assert/strict';

import { planRivers, planLakes, RIVER_KINDS } from '../services/beamngWater.js';

// World metres = (lng, lat) so the tests read in metres.
const toWorld = (lat, lng) => [lng, lat];
const line = (pts, tags) => ({ type: 'water', tags, geometry: pts.map(([x, y]) => ({ lat: y, lng: x })) });
const ring = (pts, tags) => line([...pts, pts[0]], tags);
const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

test('dry washes, culverts and drains make no River; chained ways make one', () => {
  const sloped = (x) => 100 - x * 0.01;
  const { rivers, stats } = planRivers({
    features: [
      line([[0, 0], [200, 0]], { waterway: 'river' }),
      line([[200, 0], [400, 0]], { waterway: 'river' }),
      line([[0, 50], [300, 50]], { waterway: 'stream', intermittent: 'yes' }),
      line([[0, 80], [300, 80]], { waterway: 'stream', tunnel: 'culvert' }),
      line([[0, 120], [300, 120]], { waterway: 'drain' }),
    ],
    toWorld,
    heightAt: (x) => sloped(x),
  });
  assert.equal(rivers.length, 1, 'the two river ways are chained');
  assert.deepEqual([stats.dry, stats.underground, stats.otherKinds], [1, 1, 1]);
  const r = rivers[0];
  assert.equal(r.flow, RIVER_KINDS.river.flow);
  assert.ok(r.nodes.length >= 20, `a node every ~20 m: ${r.nodes.length}`);
  assert.equal(r.nodes[0][3], RIVER_KINDS.river.width, 'no outline: width by kind');
  // the surface never rises downstream and sits a hand above the bed
  for (let i = 1; i < r.nodes.length; i++) assert.ok(r.nodes[i][2] <= r.nodes[i - 1][2] + 1e-9);
  assert.ok(Math.abs(r.nodes[0][2] - (sloped(r.nodes[0][0]) + 0.25)) < 0.1);
});

test('a stream that enters a big river is not measured across the big river', () => {
  // (a river 200 m wide running east to west, its ground sloping so it is not area water; a stream comes up from the
  // south and ends 100 m inside its outline. Across the stream there, the outline is 1,000 m of the river's length)
  const { rivers, stats } = planRivers({
    features: [
      line([[0, -200], [0, 100]], { waterway: 'stream' }),
      line([[-500, 100], [500, 100]], { waterway: 'river' }),
      ring(box(-500, 0, 500, 200), { natural: 'water', water: 'river' }),
    ],
    toWorld,
    heightAt: (x) => x * 0.02,
  });
  assert.ok(stats.nodesInOtherWater > 0, 'the stream\'s nodes in the river are found');
  const stream = rivers.filter((r) => r.kind === 'stream');
  assert.ok(stream.length >= 1);
  for (const r of stream) for (const n of r.nodes) { assert.ok(n[3] <= 12, `a stream's width: ${n[3]}`); assert.ok(n[1] <= 5, `no ribbon inside the river: y=${n[1]}`); }
  const river = rivers.find((r) => r.kind === 'river');
  const mid = river.nodes[Math.floor(river.nodes.length / 2)];
  assert.ok(mid[3] > 190 && mid[3] < 230, `the river keeps its own 200 m: ${mid[3]}`);
});

test('a riverbank outline gives the width and recentres the nodes', () => {
  const { rivers, stats } = planRivers({
    features: [
      line([[0, 10], [400, 10]], { waterway: 'river' }), // drawn 10 m off the middle of a 60 m wide bed
      ring(box(-10, -30, 410, 30), { natural: 'water', water: 'river' }),
    ],
    toWorld,
    heightAt: () => 0,
  });
  assert.equal(rivers.length, 1);
  assert.ok(stats.widthFromOutline > 0);
  const mid = rivers[0].nodes[Math.floor(rivers[0].nodes.length / 2)];
  assert.ok(mid[3] > 55 && mid[3] < 70, `about the bed's 60 m: ${mid[3]}`);
  assert.ok(Math.abs(mid[1]) < 2, `moved to the middle: y=${mid[1]}`);
});

test('a River keeps off a road beside it and is cut where a road crosses', () => {
  const { rivers, stats } = planRivers({
    features: [line([[0, 0], [400, 0]], { waterway: 'river' })],
    toWorld,
    heightAt: () => 0,
    roads: [
      { points: [[0, 8], [150, 8]], half: 3 }, // alongside: 5 m to its edge
      { points: [[250, -50], [250, 50]], half: 4 }, // across, at grade
    ],
  });
  assert.equal(rivers.length, 2, 'two pieces either side of the crossing');
  assert.equal(stats.cutAtRoads, 1);
  const beside = rivers[0].nodes.filter((n) => n[0] > 20 && n[0] < 130);
  assert.ok(beside.every((n) => n[3] / 2 <= 4 + 1e-6), 'half-width at most the 5 m to the road less 1 m');
  assert.ok(rivers.every((r) => r.nodes.every((n) => Math.abs(n[0] - 250) > 4)), 'no node on the crossing road');
});

test('lakes become a few rectangles inside the outline; riverbanks and dry lakes none', () => {
  // an L-shaped pond: a bounding box would cover the empty corner
  const L = [[0, 0], [200, 0], [200, 60], [60, 60], [60, 200], [0, 200]];
  const { tiles, stats } = planLakes({
    features: [
      ring(L, { natural: 'water', water: 'pond' }),
      ring(box(500, 0, 2500, 300), { natural: 'water', water: 'river', intermittent: 'yes' }),
      ring(box(0, 500, 100, 600), { natural: 'water', water: 'lake', intermittent: 'yes' }),
    ],
    toWorld,
    heightAt: (x, y) => (x > 60 && y > 60 ? 50 : 10), // the empty corner is high ground
  });
  assert.equal(stats.lakes, 1);
  assert.equal(stats.dry, 1);
  assert.ok(tiles.length >= 1);
  assert.ok(tiles.every((t) => t.z < 11), 'the level is the ground inside the lake');
  // the empty corner is high ground: the water may reach under it (hidden),
  // so the L is one or two blocks; every part of the pond is covered
  assert.ok(tiles.length <= 2, `an L under high ground is one or two blocks: ${tiles.length}`);
  const under = (x, y) => tiles.some((t) => Math.abs(x - t.cx) <= t.sx / 2 && Math.abs(y - t.cy) <= t.sy / 2);
  for (let x = 1; x < 200; x += 7) for (let y = 1; y < 200; y += 7) if (x <= 60 || y <= 60) assert.ok(under(x, y), `pond covered at ${x},${y}`);
  // and on low ground round it the water keeps to the outline
  const low = planLakes({ features: [ring(L, { natural: 'water', water: 'pond' })], toWorld, heightAt: (x, y) => (x > 60 && y > 60 ? 5 : 10) });
  for (const t of low.tiles) assert.ok(!(t.cx - t.sx / 2 > 62 && t.cy - t.sy / 2 > 62), `no water over the low corner: ${JSON.stringify(t)}`);
});

test('a steep stream drawn on a gully side slides onto the bed and never floats over its banks', () => {
  // V gully along y = 0 dropping 25 % downstream, with a 3 m deep dip in the
  // bed at x = 150; the stream is drawn 4 m up the side.
  const bed = (x) => 500 - x * 0.25 - (Math.abs(x - 150) < 6 ? 3 : 0);
  const heightAt = (x, y) => bed(x) + Math.abs(y) * 0.8;
  const { rivers } = planRivers({ features: [line([[0, 4], [300, 4]], { waterway: 'stream' })], toWorld, heightAt });
  assert.equal(rivers.length, 1);
  const { nodes } = rivers[0];
  const inner = nodes.slice(3, -3);
  assert.ok(inner.every(([, y]) => Math.abs(y) < 1.5), `snapped near the bed: ${inner.map(([, y]) => y.toFixed(1)).join(' ')}`);
  for (const [x, y, z, w] of nodes) {
    // never above the lowest ground across its width (plus the hand)
    let low = Infinity;
    for (let s = -1; s <= 1; s += 0.25) low = Math.min(low, heightAt(x, y + (s * w) / 2));
    assert.ok(z <= low + 0.25 + 1e-6, `node at x=${x.toFixed(0)} floats: ${z.toFixed(2)} over ${low.toFixed(2)}`);
    // and not sunk by the slope: within a metre of the bed it sits in
    assert.ok(z > bed(x) - 1 - 1e-6 || Math.abs(x - 150) < 30, `node at x=${x.toFixed(0)} buried: ${z.toFixed(2)} vs bed ${bed(x).toFixed(2)}`);
  }
});

test('lake beds: every lake recorded flat at its surface gets a bed, shore shallower, the ground around untouched', async () => {
  const { planLakes, carveLakeBeds } = await import('../services/beamngWater.js');
  // a 100 m grid at 1 m, ground at 5 m; a 40 m square pond whose ground the
  // data recorded at its surface (5 m), and a lower one at 1 m
  const N = 101; const SIZE = 100;
  const hm = new Float32Array(N * N).fill(5);
  const toPixel = (x, y) => [Math.round((x / SIZE + 0.5) * (N - 1)), Math.round((0.5 - y / SIZE) * (N - 1))];
  const at = (x, y) => { const [c, r] = toPixel(x, y); return hm[r * N + c]; };
  const sq = (x0, y0, s) => [[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s], [x0, y0]];
  // (features in lat/lng = metres here, toWorld identity)
  const feat = (ring) => ({ type: 'water', tags: { natural: 'water' }, geometry: ring.map(([x, y]) => ({ lat: y, lng: x })) });
  for (let x = 20; x <= 40; x++) for (let y = -40; y <= -20; y++) { const [c, r] = toPixel(x, y); hm[r * N + c] = 1; }
  const plan = planLakes({ features: [feat(sq(-45, -20, 40)), feat(sq(20, -40, 20))], toWorld: (lat, lng) => [lng, lat], heightAt: at });
  assert.equal(plan.lakes.length, 2);
  const beds = carveLakeBeds(plan.lakes, { heightMap: hm, width: N, height: N, worldSize: SIZE, minHeight: 0 });
  beds.apply((idx, v) => { hm[idx] = v; });
  const level = plan.lakes[0].level;
  assert.ok(Math.abs(at(-25, 0) - (level - 1.5)) < 0.05, `middle ${at(-25, 0)} vs level ${level}`);
  assert.ok(at(-44.5, 0) > level - 0.6, 'shallow at the shore');
  assert.equal(at(-60, 0), 5, 'outside untouched');
  const level2 = plan.lakes[1].level;
  assert.ok(Math.abs(at(30, -30) - (level2 - 1.5)) < 0.05, 'the lower pond gets its own bed');
  assert.equal(at(10, -30), 5, 'between them untouched');
});

test('lake beds: no bed under ground a road keeps (its sidewalk, the quay)', async () => {
  const { planLakes, carveLakeBeds } = await import('../services/beamngWater.js');
  const N = 101; const SIZE = 100;
  const hm = new Float32Array(N * N).fill(5);
  const toPixel = (x, y) => [Math.round((x / SIZE + 0.5) * (N - 1)), Math.round((0.5 - y / SIZE) * (N - 1))];
  const at = (x, y) => { const [c, r] = toPixel(x, y); return hm[r * N + c]; };
  const ring = [[-40, -20], [0, -20], [0, 20], [-40, 20], [-40, -20]];
  const plan = planLakes({ features: [{ type: 'water', tags: { natural: 'water' }, geometry: ring.map(([x, y]) => ({ lat: y, lng: x })) }], toWorld: (lat, lng) => [lng, lat], heightAt: at });
  carveLakeBeds(plan.lakes, { heightMap: hm, width: N, height: N, worldSize: SIZE, minHeight: 0 }, { keep: (x) => x > -6 })
    .apply((idx, v) => { hm[idx] = v; });
  assert.equal(at(-3, 0), 5, 'kept beside the road');
  assert.ok(at(-20, 0) < 4, 'carved in the middle');
});

test('a wide or tidal flat river outline is area water with no ribbon; narrow or sloping ones stay Rivers', () => {
  // a 400 m wide river along y = 0..400, its ground flattened at 0.2 m, the banks at 3 m
  const wide = [
    ring(box(0, 0, 1000, 400), { natural: 'water', water: 'river' }),
    line([[0, 200], [1000, 200]], { waterway: 'river', name: 'Wide' }),
  ];
  const flat = (x, y) => (y >= 0 && y <= 400 ? 0.2 : 3);
  const lakes = planLakes({ features: wide, toWorld, heightAt: flat });
  assert.equal(lakes.stats.riverAreas, 1);
  assert.ok(lakes.tiles.length > 0 && lakes.tiles.every((t) => Math.abs(t.z - 0.25) < 0.01), 'tiles at the flattened level');
  const covered = lakes.tiles.reduce((a, t) => a + t.sx * t.sy, 0);
  assert.ok(covered > 1000 * 400 * 0.9, `tiles reach the banks: ${covered.toFixed(0)} m²`);
  const { rivers, stats } = planRivers({ features: wide, toWorld, heightAt: flat });
  assert.equal(rivers.length, 0, 'no ribbon inside area water');
  assert.ok(stats.nodesInAreaWater > 40);

  // narrow (60 m) and not tidal: a River as wide as its outline, no tiles
  const narrow = [
    ring(box(0, 0, 1000, 60), { natural: 'water', water: 'river' }),
    line([[0, 30], [1000, 30]], { waterway: 'river' }),
  ];
  const flatN = (x, y) => (y >= 0 && y <= 60 ? 0.2 : 3);
  assert.equal(planLakes({ features: narrow, toWorld, heightAt: flatN }).stats.riverAreas, 0);
  const rn = planRivers({ features: narrow, toWorld, heightAt: flatN }).rivers;
  assert.equal(rn.length, 1);
  assert.ok(rn[0].nodes[10][3] > 55, `width from the outline: ${rn[0].nodes[10][3]}`);
  // the same narrow one tagged tidal: area water
  narrow[0].tags.tidal = 'yes';
  assert.equal(planLakes({ features: narrow, toWorld, heightAt: flatN }).stats.riverAreas, 1);

  // wide but falling 10 m along its length: stays a ribbon (one flat level would flood or float)
  const sloped = (x, y) => (y >= 0 && y <= 400 ? 10 - x * 0.01 : 13 - x * 0.01);
  assert.equal(planLakes({ features: wide, toWorld, heightAt: sloped }).stats.riverAreas, 0);
  assert.equal(planRivers({ features: wide, toWorld, heightAt: sloped }).rivers.length, 1);
});

test("a chunk of a level takes the whole map's decision on a river outline: area water there, no ribbon in it here", () => {
  // the window sees only a narrow strip of a river the whole map judged wide and flat (Chicago 4096, main stem)
  const features = [
    { ...ring(box(0, 0, 1000, 60), { natural: 'water', water: 'river' }), id: 7 },
    line([[0, 30], [1000, 30]], { waterway: 'river' }),
  ];
  const flatN = (x, y) => (y >= 0 && y <= 60 ? 0.2 : 3);
  assert.equal(planRivers({ features, toWorld, heightAt: flatN }).rivers.length, 1, 'judged alone: a ribbon');
  const planned = planRivers({ features, toWorld, heightAt: flatN, levelOf: (f) => (f.id === 7 ? 0.25 : undefined) });
  assert.equal(planned.rivers.length, 0, 'planned area water: no ribbon');
  assert.equal(planned.stats.areasPlanned, 1);
  // the plan saying "no standing water" keeps the ribbon, its width still from the outline
  const ribbon = planRivers({ features, toWorld, heightAt: flatN, levelOf: (f) => (f.id === 7 ? null : undefined) }).rivers;
  assert.equal(ribbon.length, 1);
  assert.ok(ribbon[0].nodes[10][3] > 55, `width from the outline: ${ribbon[0].nodes[10][3]}`);
});

test('lake tiles reach a diagonal shore everywhere where the bank is higher; on flat ground they keep to the outline', () => {
  // a 600 m square turned 30 degrees: every shore diagonal to the grid
  const c = Math.cos(Math.PI / 6); const s = Math.sin(Math.PI / 6);
  const pts = box(-300, -300, 300, 300).map(([x, y]) => [x * c - y * s, x * s + y * c]);
  const feat = ring(pts, { natural: 'water', water: 'lake' });
  const inside = (x, y) => { const u = x * c + y * s; const v = -x * s + y * c; return Math.abs(u) <= 300 && Math.abs(v) <= 300; };
  const dist = (x, y) => Math.min(...pts.map((a, i) => {
    const b = pts[(i + 1) % pts.length]; const vx = b[0] - a[0]; const vy = b[1] - a[1];
    const f = Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / (vx * vx + vy * vy)));
    return Math.hypot(a[0] + vx * f - x, a[1] + vy * f - y);
  }));
  const measure = (heightAt) => {
    const { tiles } = planLakes({ features: [feat], toWorld, heightAt });
    const under = (x, y) => tiles.some((t) => Math.abs(x - t.cx) <= t.sx / 2 && Math.abs(y - t.cy) <= t.sy / 2);
    let missed = 0; let depthMissed = 0;
    for (let x = -420; x <= 420; x += 3) for (let y = -420; y <= 420; y += 3) {
      if (inside(x, y) && !under(x, y)) { missed++; depthMissed = Math.max(depthMissed, dist(x, y)); }
    }
    let past = 0;
    for (const t of tiles) for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const x = t.cx + (dx * t.sx) / 2; const y = t.cy + (dy * t.sy) / 2;
      if (!inside(x, y)) past = Math.max(past, dist(x, y));
    }
    return { tiles, missed, depthMissed, past };
  };
  // banks 2 m over the water: no gap at all, past the shore by one 4 m cell at most
  const banked = measure((x, y) => (inside(x, y) ? 1 : 3));
  assert.equal(banked.missed, 0, 'no gap between the water and the shore');
  // (under a bank that hides it the water may reach on: a few big blocks, not hundreds)
  assert.ok(banked.tiles.length <= 20, `a few blocks under hiding banks: ${banked.tiles.length}`);
  // lower ground round the lake: cells past the shore dropped, within half a cell either way
  const low = measure((x, y) => (inside(x, y) ? 1 : 0.5));
  assert.ok(low.past <= 2 * Math.SQRT2 + 0.5, `half a cell past the shore at most: ${low.past.toFixed(1)} m`);
  assert.ok(low.depthMissed <= 2 * Math.SQRT2 + 0.5, `gaps only along the shore: ${low.depthMissed.toFixed(1)} m`);
  // level ground running on round the lake (a plain, not the survey's water): the same
  const level = measure(() => 1);
  assert.ok(level.past <= 2 * Math.SQRT2 + 0.5, `half a cell past the shore at most: ${level.past.toFixed(1)} m`);
  assert.ok(level.depthMissed <= 2 * Math.SQRT2 + 0.5, `gaps only along the shore: ${level.depthMissed.toFixed(1)} m`);
});

test('lake tiles: the survey water past the outline is covered up to the bank, in a few blocks; lower ground stays dry', () => {
  // a 600 m lake turned 30 degrees; the survey's water reaches 8 m past the mapped outline, then a bank; a gorge
  // 5 m under the water begins 2 m past the south-east shore (below a dam)
  const c = Math.cos(Math.PI / 6); const s = Math.sin(Math.PI / 6);
  const pts = box(-300, -300, 300, 300).map(([x, y]) => [x * c - y * s, x * s + y * c]);
  const feat = ring(pts, { natural: 'water', water: 'reservoir' });
  const uv = (x, y) => [x * c + y * s, -x * s + y * c];
  const heightAt = (x, y) => { const [u, v] = uv(x, y); if (u > 302 && Math.abs(v) < 100) return -4; return Math.max(Math.abs(u), Math.abs(v)) <= 308 ? 1 : 4; };
  const { tiles, stats } = planLakes({ features: [feat], toWorld, heightAt });
  assert.ok(tiles.length <= 30, `a few blocks, not a strip per shore cell: ${tiles.length}`);
  assert.ok(stats.fringeCells > 0);
  const under = (x, y) => tiles.some((t) => Math.abs(x - t.cx) <= t.sx / 2 && Math.abs(y - t.cy) <= t.sy / 2);
  let dryFringe = 0; let wetGorge = 0;
  for (let u = -330; u <= 330; u += 3) for (let v = -330; v <= 330; v += 3) {
    const x = u * c - v * s; const y = u * s + v * c;
    if (Math.max(Math.abs(u), Math.abs(v)) <= 304 && !(u > 296) && !under(x, y)) dryFringe++;
    if (u > 310 && Math.abs(v) < 90 && under(x, y)) wetGorge++;
  }
  assert.equal(dryFringe, 0, 'water up to the bank');
  assert.equal(wetGorge, 0, 'no water over the gorge');
});

test('lake beds: a bank inside the outline is left, no wall along the shore', async () => {
  const { planLakes, carveLakeBeds } = await import('../services/beamngWater.js');
  // a 100 m grid at 1 m: water recorded flat at 10 m for x < 0, a bank rising
  // 1 m per metre east of x = 0 to 40 m, and the lake outline reaching 30 m up it
  const N = 101; const SIZE = 100;
  const ground = (x) => (x < 0 ? 10 : 10 + x);
  const hm = new Float32Array(N * N);
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) hm[r * N + c] = ground((c / (N - 1) - 0.5) * SIZE);
  const toPixel = (x, y) => [Math.round((x / SIZE + 0.5) * (N - 1)), Math.round((0.5 - y / SIZE) * (N - 1))];
  const at = (x, y) => { const [c, r] = toPixel(x, y); return hm[r * N + c]; };
  const ring = [[-45, -30], [30, -30], [30, 30], [-45, 30], [-45, -30]];
  const plan = planLakes({ features: [{ type: 'water', tags: { natural: 'water', water: 'reservoir' }, geometry: ring.map(([x, y]) => ({ lat: y, lng: x })) }], toWorld: (lat, lng) => [lng, lat], heightAt: at });
  const level = plan.lakes[0].level;
  carveLakeBeds(plan.lakes, { heightMap: hm, width: N, height: N, worldSize: SIZE, minHeight: 0 }).apply((idx, v) => { hm[idx] = v; });
  assert.ok(at(-20, 0) < level - 1, 'the bed under the water is cut');
  assert.equal(at(10, 0), 20, 'the bank 10 m over the water is left');
  assert.equal(at(25, 0), 35, 'and higher up too');
  // (above the water, where a wall would show: at most a short steepening at
  // the waterline, never the wall the old cut left)
  let worst = 0;
  for (let x = -44; x < 29; x++) if (Math.max(at(x, 0), at(x + 1, 0)) > level) worst = Math.max(worst, Math.abs(at(x + 1, 0) - at(x, 0)));
  assert.ok(worst <= 3, `no wall over the water: steepest step ${worst.toFixed(2)} m per metre`);
  // (the old cut took the whole 30 m of bank inside the outline down to the bed)
  assert.ok(at(29, 0) > 30, 'the top of the bank inside the outline stays');
});

test('the sea floor: where the land cover says water and the ground sits at the sea surface, it goes under the sea; land and high ground untouched', async () => {
  const { lowerSeabed } = await import('../services/beamngWater.js');
  // 100 x 100 heightmap; the east half is sea per the land cover, recorded at the
  // water surface (z 0.02 with sea 0); a sandbar at 3 m in it; the west half land at 0.1
  const W = 100; const hm = new Float32Array(W * W);
  for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) hm[r * W + c] = c >= 50 ? (c >= 80 && c < 85 ? 3 : 0.02) : 0.1;
  const n = 20; const grid = new Uint8Array(n * n);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) grid[r * n + c] = c >= 10 ? 80 : 30;
  const res = lowerSeabed({ heightMap: hm, width: W, height: W, minHeight: 0 }, { grid, n }, 0);
  res.apply((i, v) => { hm[i] = v; });
  assert.ok(res.pixels > 0);
  assert.ok(hm[50 * W + 67] <= -1.9, `open sea under the water: ${hm[50 * W + 67]}`);
  // (the sandbar stands over the water: the floor rises toward it, as it does toward the shore)
  assert.ok(hm[50 * W + 77] > hm[50 * W + 67], `the floor rises toward the sandbar: ${hm[50 * W + 77]}`);
  assert.ok(hm[50 * W + 52] < 0 && hm[50 * W + 52] > -1.9, `the shore deepens gently: ${hm[50 * W + 52]}`);
  assert.equal(hm[50 * W + 82], 3, 'ground well over the sea is left');
  assert.ok(Math.abs(hm[50 * W + 20] - 0.1) < 1e-6, 'land is left');
  assert.equal(lowerSeabed({ heightMap: hm, width: W, height: W }, null, 0).pixels, 0, 'no land cover: nothing');
});

test('lake depth: from the shore slope in a valley, from an OSM depth tag, shallow for river areas, deepening off the map edge', async () => {
  const { planLakes, carveLakeBeds, tagDepthM } = await import('../services/beamngWater.js');
  assert.equal(tagDepthM({ depth: '12' }), 12);
  assert.equal(tagDepthM({ maxdepth: '40 ft' }), 12.192);
  assert.equal(tagDepthM({ 'depth:max': '7,5 m' }), 7.5);
  assert.equal(tagDepthM({ depth: 'deep' }), null);
  // a 400 m map at 2 m; a V valley along y, sides rising 0.4 m per m from x = 0;
  // the data records the water flat at 20 m where the valley floor is under it (|x| < 50)
  const N = 201; const SIZE = 400;
  const valley = (x) => Math.max(20, 20 + 0.4 * (Math.abs(x) - 50));
  const build = () => { const hm = new Float32Array(N * N); for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) hm[r * N + c] = valley((c / (N - 1) - 0.5) * SIZE); return hm; };
  const toPixel = (x, y) => [Math.round((x / SIZE + 0.5) * (N - 1)), Math.round((0.5 - y / SIZE) * (N - 1))];
  const lakeRing = [[-50, -150], [50, -150], [50, 150], [-50, 150], [-50, -150]];
  const run = (tags, ring = lakeRing) => {
    const hm = build();
    const at = (x, y) => { const [c, r] = toPixel(x, y); return hm[r * N + c]; };
    const plan = planLakes({ features: [{ type: 'water', tags, geometry: ring.map(([x, y]) => ({ lat: y, lng: x })) }], toWorld: (lat, lng) => [lng, lat], heightAt: at });
    const beds = carveLakeBeds(plan.lakes, { heightMap: hm, width: N, height: N, worldSize: SIZE, minHeight: 0 });
    beds.apply((idx, v) => { hm[idx] = v; });
    return { at, level: plan.lakes[0]?.level, beds };
  };
  // the slope (0.4) carried under the water: half of it times the 50 m to the shore = 10 m deep in the middle
  const v = run({ natural: 'water' });
  assert.equal(v.beds.lakes[0].source, 'slope');
  assert.ok(Math.abs(v.beds.lakes[0].slope - 0.4) < 0.05, `slope ${v.beds.lakes[0].slope}`);
  assert.ok(Math.abs(v.at(0, 0) - (v.level - v.beds.lakes[0].depth)) < 0.3, 'deepest in the middle');
  assert.ok(v.beds.lakes[0].depth > 8 && v.beds.lakes[0].depth < 12, `depth ${v.beds.lakes[0].depth}`);
  assert.ok(v.at(-40, 0) > v.at(-20, 0) && v.at(-20, 0) > v.at(0, 0) - 1e-6, 'deepening away from the shore');
  assert.ok(v.at(-48, 0) > v.level - 1.6, 'shallow at the shore');
  // tagged: its own depth
  const t = run({ natural: 'water', depth: '25' });
  assert.equal(t.beds.lakes[0].source, 'osm');
  assert.ok(Math.abs(t.at(0, 0) - (t.level - 25)) < 0.3);
  // a river drawn as area water: never deep
  const r = run({ natural: 'water', water: 'river' });
  if (r.beds.lakes.length) assert.ok(r.beds.lakes[0].depth <= 4 && r.at(0, 0) >= r.level - 4.01);
  // running off the map's north edge: no shore there, deeper towards it
  const off = run({ natural: 'water' }, [[-50, -150], [50, -150], [50, 260], [-50, 260], [-50, -150]]);
  assert.ok(off.at(0, 190) <= off.at(0, -100) + 1e-6, 'deeper towards the map edge than near the south shore');
});

test('a reservoir is deepest against its dam, its floor rising away from it; the dam is no shore', async () => {
  const { planLakes, carveLakeBeds } = await import('../services/beamngWater.js');
  // a 400 m map at 2 m: a valley along y (sides 0.4 per m), water flat at 20 m
  // for |x| < 50, a dam across it at y = -150 with the valley 60 m lower beyond
  const N = 201; const SIZE = 400;
  const g = (x, y) => (y < -155 ? -40 : 20) + Math.max(0, 0.4 * (Math.abs(x) - 50));
  const hm = new Float32Array(N * N);
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) hm[r * N + c] = g((c / (N - 1) - 0.5) * SIZE, (0.5 - r / (N - 1)) * SIZE);
  const toPixel = (x, y) => [Math.round((x / SIZE + 0.5) * (N - 1)), Math.round((0.5 - y / SIZE) * (N - 1))];
  const at = (x, y) => { const [c, r] = toPixel(x, y); return hm[r * N + c]; };
  const ring = [[-50, -150], [50, -150], [50, 150], [-50, 150], [-50, -150]];
  const plan = planLakes({ features: [{ type: 'water', tags: { natural: 'water', water: 'reservoir' }, geometry: ring.map(([x, y]) => ({ lat: y, lng: x })) }], toWorld: (lat, lng) => [lng, lat], heightAt: at });
  const level = plan.lakes[0].level;
  const beds = carveLakeBeds(plan.lakes, { heightMap: hm, width: N, height: N, worldSize: SIZE, minHeight: 0 }, { dams: [{ line: [[-60, -152], [60, -152]], height: null }] });
  beds.apply((idx, v) => { hm[idx] = v; });
  assert.equal(beds.lakes[0].source, 'dam');
  assert.ok(beds.lakes[0].damDepth > 55 && beds.lakes[0].damDepth < 65, `depth at the dam from the valley below: ${beds.lakes[0].damDepth}`);
  // deep right against the dam (no shore there), shallower up the valley
  assert.ok(at(0, -140) < level - 30, `by the dam: ${at(0, -140)}`);
  assert.ok(at(0, 100) > at(0, -100), 'the floor rises away from the dam');
  // a height tag wins
  const hm2 = new Float32Array(N * N);
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) hm2[r * N + c] = g((c / (N - 1) - 0.5) * SIZE, (0.5 - r / (N - 1)) * SIZE);
  const tagged = carveLakeBeds(plan.lakes, { heightMap: hm2, width: N, height: N, worldSize: SIZE, minHeight: 0 }, { dams: [{ line: [[-60, -152], [60, -152]], height: '100' }] });
  assert.equal(tagged.lakes[0].damDepth, 96);
});

test('lake banks: the ground over the water is left exactly as surveyed, a wall at the waterline included', async () => {
  const { planLakes, carveLakeBeds } = await import('../services/beamngWater.js');
  // a 200 m grid at 1 m: a lake recorded flat at 100 m west of x = 0; east of
  // it the hillside starts 10 m up (a reservoir surveyed at low water) and
  // climbs at 60 %; the outline reaches 20 m up the bank
  const N = 201; const SIZE = 200;
  const ground = (x) => (x <= 0 ? 100 : 110 + 0.6 * x);
  const hm = new Float32Array(N * N);
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) hm[r * N + c] = ground((c / (N - 1) - 0.5) * SIZE);
  const toPixel = (x, y) => [Math.round((x / SIZE + 0.5) * (N - 1)), Math.round((0.5 - y / SIZE) * (N - 1))];
  const at = (x, y) => { const [c, r] = toPixel(x, y); return hm[r * N + c]; };
  const ring = [[-90, -80], [20, -80], [20, 80], [-90, 80], [-90, -80]];
  const plan = planLakes({ features: [{ type: 'water', tags: { natural: 'water', water: 'reservoir' }, geometry: ring.map(([x, y]) => ({ lat: y, lng: x })) }], toWorld: (lat, lng) => [lng, lat], heightAt: at });
  const beds = carveLakeBeds(plan.lakes, { heightMap: hm, width: N, height: N, worldSize: SIZE, minHeight: 0 });
  beds.apply((idx, v) => { hm[idx] = v; });
  // (cutting the bank back into a ramp lost the real shoreline: tester report, 0.2.16)
  for (let x = 1; x <= 60; x++) assert.ok(Math.abs(at(x, 0) - ground(x)) < 1e-3, `the bank at ${x} m is as surveyed`);
  assert.equal(beds.lakes[0].banksEased, undefined);
  assert.ok(at(-40, 0) < 99, 'the bed under the water is cut');
  // (and the bed starts shallow at the survey's waterline, not at the outline 20 m up the bank)
  assert.ok(at(-1, 0) > 100 - 2 && at(-1, 0) < 100, `shallow at the waterline: ${at(-1, 0).toFixed(2)}`);
});

test('lake beds: no creases down the middle of a bay; a thin low seam in the water is cut with it', async () => {
  const { planLakes, carveLakeBeds } = await import('../services/beamngWater.js');
  // a 300 m square lake recorded flat at 50 m in a 400 m grid at 1 m, banks
  // climbing at 50 % round it; a seam 2 m wide and 1 m high runs across it
  const N = 401; const SIZE = 400;
  const hm = new Float32Array(N * N);
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    const x = (c / (N - 1) - 0.5) * SIZE; const y = (0.5 - r / (N - 1)) * SIZE;
    const out = Math.max(Math.abs(x), Math.abs(y)) - 150;
    hm[r * N + c] = out > 0 ? 50 + 0.5 * out : (Math.abs(y - 40) <= 1 ? 51 : 50);
  }
  const toPixel = (x, y) => [Math.round((x / SIZE + 0.5) * (N - 1)), Math.round((0.5 - y / SIZE) * (N - 1))];
  const at = (x, y) => { const [c, r] = toPixel(x, y); return hm[r * N + c]; };
  const ring = [[-150, -150], [150, -150], [150, 150], [-150, 150], [-150, -150]];
  const plan = planLakes({ features: [{ type: 'water', tags: { natural: 'water', water: 'lake' }, geometry: ring.map(([x, y]) => ({ lat: y, lng: x })) }], toWorld: (lat, lng) => [lng, lat], heightAt: at });
  carveLakeBeds(plan.lakes, { heightMap: hm, width: N, height: N, worldSize: SIZE, minHeight: 0 }).apply((idx, v) => { hm[idx] = v; });
  // the seam is gone: the bed runs through it
  assert.ok(Math.abs(at(0, 40) - (at(0, 37) + at(0, 43)) / 2) < 0.2, `no ridge left at the seam: ${at(0, 40).toFixed(2)} between ${at(0, 37).toFixed(2)} and ${at(0, 43).toFixed(2)}`);
  // along the diagonal (equally far from two shores: the old bed's crease) the slope turns gently
  let worst = 0;
  for (let x = -100; x <= 100; x++) {
    // across the diagonal, at right angles to it
    const k = (d) => at(x + d, x - d);
    worst = Math.max(worst, Math.abs(k(2) - 2 * k(0) + k(-2)) / 4);
  }
  assert.ok(worst < 0.05, `the bed bends at most ${worst.toFixed(3)} m per m² across the diagonal`);
});

test('lake beds: a lake that arrives in pieces (cut along map tiles) is dug as one, no ridge along the seam', async () => {
  const { planLakes, carveLakeBeds } = await import('../services/beamngWater.js');
  // a 300 x 200 m lake recorded flat at 50 m in a 400 m grid at 1 m, banks
  // climbing at 50 % round it; mapped as two outlines meeting at x = 0
  const N = 401; const SIZE = 400;
  const hm = new Float32Array(N * N);
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    const x = (c / (N - 1) - 0.5) * SIZE; const y = (0.5 - r / (N - 1)) * SIZE;
    const out = Math.max(Math.abs(x) - 150, Math.abs(y) - 100);
    hm[r * N + c] = out > 0 ? 50 + 0.5 * out : 50;
  }
  const toPixel = (x, y) => [Math.round((x / SIZE + 0.5) * (N - 1)), Math.round((0.5 - y / SIZE) * (N - 1))];
  const at = (x, y) => { const [c, r] = toPixel(x, y); return hm[r * N + c]; };
  const piece = (xa, xb) => ({ type: 'water', tags: { natural: 'water', water: 'lake' }, geometry: [[xa, -100], [xb, -100], [xb, 100], [xa, 100], [xa, -100]].map(([x, y]) => ({ lat: y, lng: x })) });
  const plan = planLakes({ features: [piece(-150, 0), piece(0, 150)], toWorld: (lat, lng) => [lng, lat], heightAt: at });
  assert.equal(plan.lakes.length, 2);
  const beds = carveLakeBeds(plan.lakes, { heightMap: hm, width: N, height: N, worldSize: SIZE, minHeight: 0 });
  beds.apply((idx, v) => { hm[idx] = v; });
  assert.equal(beds.lakes.length, 1, 'one body of water in the report');
  // (dug apart, the bed stood 0.3 m under the water all along x = 0)
  assert.ok(at(0, 0) < at(-40, 0) + 0.5 && at(0, 0) < at(40, 0) + 0.5, `the seam is as deep as the bed beside it: ${at(0, 0).toFixed(2)} vs ${at(-40, 0).toFixed(2)} and ${at(40, 0).toFixed(2)}`);
  assert.ok(at(0, 0) < 50 - 5, `and deep: ${at(0, 0).toFixed(2)}`);
});

test('coarse elevation: the land\'s height carried out over the sea goes under it; a hill lake and the land do not', async () => {
  const { lowerSeabed } = await import('../services/beamngWater.js');
  // a 1 km square at 5 m a point (200 x 200), land cover at 10 m (100 x 100): land west of x = 400 m, the sea east
  // of it. As 30 m data has it: 3.3 m of "ground" at the shore falling to the sea's level 100 m out, level beyond.
  const W = 200; const n = 100; const grid = new Uint8Array(n * n);
  const hm = new Float32Array(W * W);
  const xOf = (c) => c * 5; const lake = (x, y) => Math.hypot(x - 150, y - 150) < 60;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) { const x = c * 10 + 5; const y = r * 10 + 5; grid[r * n + c] = x > 400 || lake(x, y) ? 80 : 30; }
  for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) {
    const x = xOf(c); const y = r * 5;
    hm[r * W + c] = x <= 400 ? 5 + (400 - x) * 0.05 : lake(x, y) ? 0 : Math.max(0, 3.3 * (1 - (x - 400) / 100));
    if (lake(x, y)) hm[r * W + c] = 40;   // a lake up on the land, its surface at 40 m
  }
  const before = hm.slice();
  // (a fine survey: only the water's own surface is lowered, the 3.3 m stays)
  { const fine = hm.slice(); lowerSeabed({ heightMap: fine, width: W, height: W, minHeight: 0 }, { grid, n }, 0).apply((idx, v) => { fine[idx] = v; }); assert.equal(fine[100 * W + 83], hm[100 * W + 83], 'fine survey: ground standing over the sea near the shore is left'); assert.ok(fine[100 * W + 160] <= -1.9, 'fine survey: the water\'s own surface far out still goes under'); }
  const res = lowerSeabed({ heightMap: hm, width: W, height: W, minHeight: 0 }, { grid, n }, 0, { coarse: true });
  res.apply((idx, v) => { hm[idx] = v; });
  const at = (x, y) => hm[Math.round(y / 5) * W + Math.round(x / 5)];
  assert.ok(at(415, 500) < -0.3, `15 m off the shore the floor is under the sea: ${at(415, 500).toFixed(2)} (was ${before[100 * W + 83].toFixed(2)})`);
  assert.ok(at(450, 500) <= -1.9, `50 m out: ${at(450, 500).toFixed(2)}`);
  assert.ok(at(800, 500) <= -1.9, `far out: ${at(800, 500).toFixed(2)}`);
  assert.equal(at(300, 500), before[100 * W + 60], 'the land is left alone');
  assert.equal(at(150, 150), 40, 'a lake up on the land is not the sea');
  // lowered only, and nothing without a sea at the sea's level to join
  for (let i = 0; i < hm.length; i++) assert.ok(hm[i] <= before[i] + 1e-6);
  const dry = new Float32Array(W * W).fill(3);   // "water" in the land cover, but all of it 3 m up: a reservoir, no sea
  assert.equal(lowerSeabed({ heightMap: dry, width: W, height: W, minHeight: 0 }, { grid, n }, 0, { coarse: true }).pixels, 0);
});

test('coarse elevation: the mapped coastline decides the sea where the land cover\'s shore runs seaward of it', async () => {
  const { lowerSeabed } = await import('../services/beamngWater.js');
  // 128 cells of 4 m: land east of x = 0 (the coastline), the land cover's water only from 60 m out,
  // and the 30 m data holding the strip between 8 m up
  const W = 128; const ws = W * 4; const heightMap = new Float32Array(W * W); const lc = new Uint8Array(W * W);
  for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) { const x = (c + 0.5 - W / 2) * 4; heightMap[r * W + c] = x > 0 ? 20 : x > -60 ? 8 : 0; lc[r * W + c] = x > -60 ? 60 : 80; }
  const grid = () => ({ heightMap: Float32Array.from(heightMap), width: W, height: W, minHeight: 0, worldSize: ws });
  // the coastline along x = 0, land to the east: OpenStreetMap draws it with the land on the left, so it runs south
  const north = [[[0, 250], [0, -250]]]; const south = [[[0, -250], [0, 250]]];   // (north: the right way; south: reversed)
  const without = lowerSeabed(grid(), { grid: lc, n: W }, 0, { coarse: true });
  assert.equal(without.under(-30, 0), false, 'without a coastline the 8 m strip is over the 6 m limit: left');
  const withCoast = lowerSeabed(grid(), { grid: lc, n: W }, 0, { coarse: true, coast: north });
  assert.equal(withCoast.under(-30, 0), true, 'the strip on the coastline\'s sea side goes under');
  assert.equal(withCoast.under(-10, 0), true, 'nearly up to the line');
  assert.equal(withCoast.under(-1, 0), false, 'the last couple of metres before it stay: a promenade mapped on the line keeps its ground');
  assert.equal(withCoast.under(30, 0), false, 'the land does not');
  // drawn the wrong way round: the land cover's water disagrees, the coastline is not believed
  const wrong = lowerSeabed(grid(), { grid: lc, n: W }, 0, { coarse: true, coast: south });
  assert.equal(wrong.under(30, 0), false, 'no land drowned');
  assert.equal(wrong.under(-30, 0), false);
  // a coastline that stops half way down the map says nothing past its end
  const half = lowerSeabed(grid(), { grid: lc, n: W }, 0, { coarse: true, coast: [[[0, 250], [0, 0]]] });
  assert.equal(half.under(-30, 100), true, 'beside the line: sea');
  assert.equal(half.under(-30, -60), false, 'past its end: not judged');
  assert.equal(half.under(30, -60), false);
  // a fine survey: the coastline adds nothing
  assert.equal(lowerSeabed(grid(), { grid: lc, n: W }, 0, { coarse: false, coast: north }).under(-30, 0), false);
  // a cliff the data did resolve on the sea side (60 m): left
  const cliff = grid(); for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) { const x = (c + 0.5 - W / 2) * 4; if (x > -20 && x <= 0) cliff.heightMap[r * W + c] = 60; }
  assert.equal(lowerSeabed(cliff, { grid: lc, n: W }, 0, { coarse: true, coast: north }).under(-10, 0), false);
});

test('a breakwater the coastline is drawn round stays; a pier mapped as an area stands 1.5 m over the sea', async () => {
  const { lowerSeabed } = await import('../services/beamngWater.js');
  const W = 128; const ws = W * 4; const heightMap = new Float32Array(W * W); const lc = new Uint8Array(W * W);
  // land east of x = 100; sea west of it at 0; a breakwater 16 m wide running west from the shore along y = 0, 4 m high,
  // which the land cover's cells call water
  const onBreakwater = (x, y) => x > -100 && x <= 100 && Math.abs(y) < 8;
  for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) { const x = (c + 0.5 - W / 2) * 4; const y = (W / 2 - r - 0.5) * 4; heightMap[r * W + c] = x > 100 ? 20 : onBreakwater(x, y) ? 4 : 0; lc[r * W + c] = x > 100 ? 60 : 80; }
  const grid = () => ({ heightMap: Float32Array.from(heightMap), width: W, height: W, minHeight: 0, worldSize: ws });
  // the coastline, land on its left: south along the shore, out round the breakwater, on south
  const coast = [[[100, 250], [100, 8], [-100, 8], [-100, -8], [100, -8], [100, -250]]];
  const plain = lowerSeabed(grid(), { grid: lc, n: W }, 0, { coarse: true });
  assert.equal(plain.under(0, 0), true, 'without the coastline the breakwater goes under with the water round it');
  const kept = lowerSeabed(grid(), { grid: lc, n: W }, 0, { coarse: true, coast });
  assert.equal(kept.under(0, 0), false, 'with it the breakwater stays');
  assert.equal(kept.under(0, 60), true, 'the sea beside it is sea');
  // a cargo pier mapped as an area, out in the water: nothing of it in the data
  const pier = [[[-150, -120], [-90, -120], [-90, -60], [-150, -60]]];
  const g = grid(); const plan = lowerSeabed(g, { grid: lc, n: W }, 0, { coarse: true, coast, piers: pier });
  assert.ok(plan.pierPixels > 150, `${plan.pierPixels} grid points`);
  const out = Float32Array.from(g.heightMap); plan.apply((idx, v) => { out[idx] = v; });
  const at = (x, y) => out[(Math.round((0.5 - y / ws) * W) - 1) * W + Math.round((x / ws + 0.5) * W)];
  assert.ok(Math.abs(at(-120, -90) - 1.5) < 0.01, `the pier's top: ${at(-120, -90)}`);
  assert.ok(at(-200, -90) < -0.5, 'the sea floor beside it is under');
  // coarse elevation holding the pier 7 m up (the shore's height carried out): brought down to 2.5 m; a fine survey's is left
  const high = grid(); for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) { const x = (c + 0.5 - W / 2) * 4; const y = (W / 2 - r - 0.5) * 4; if (x > -170 && x < -70 && y > -140 && y < -40) high.heightMap[r * W + c] = 7; }
  const hp = lowerSeabed(high, { grid: lc, n: W }, 0, { coarse: true, coast, piers: pier }); const ho = Float32Array.from(high.heightMap); hp.apply((idx, v) => { ho[idx] = v; });
  const pierTop = ho[(Math.round((0.5 - (-90) / ws) * W) - 1) * W + Math.round((-120 / ws + 0.5) * W)];
  assert.ok(pierTop >= 1.5 - 0.01 && pierTop <= 2.5 + 0.01, `the carried height comes down to a pier's: ${pierTop}`);
  const fineHigh = grid(); fineHigh.heightMap.set(high.heightMap);
  assert.equal(lowerSeabed(fineHigh, { grid: lc, n: W }, 0, { coarse: false, piers: pier }).pierPixels, 0, 'a fine survey has the pier as it is');
  // (a fine survey with the pier at the sea: a bare-earth survey took it out, as San Diego's Broadway Pier; it is stood up)
  const under = grid(); for (let i = 0; i < under.heightMap.length; i++) if (under.heightMap[i] === 0) under.heightMap[i] = -1.4;
  assert.ok(lowerSeabed(under, { grid: lc, n: W }, 0, { coarse: false, piers: pier }).pierPixels > 150, 'a fine survey holding the pier under the sea has it stood up');
  assert.equal(lowerSeabed(grid(), { grid: lc, n: W }, 0, { coarse: false, piers: pier }).pierPixels, 0, 'one at the water itself (a quay at sea level) is left');
  // the same pier where the data has land (a pier on a quay): left as it is
  const dry = grid(); for (let i = 0; i < dry.heightMap.length; i++) dry.heightMap[i] = 3;
  assert.equal(lowerSeabed(dry, { grid: new Uint8Array(W * W).fill(60), n: W }, 0, { coarse: false, piers: pier }).pierPixels, 0);
  // a pier on a river far over the sea (the Chicago River, 175 m up): not brought down to the sea
  const inland = grid(); for (let i = 0; i < inland.heightMap.length; i++) inland.heightMap[i] += 175;
  assert.equal(lowerSeabed(inland, { grid: lc, n: W }, 0, { coarse: true, piers: pier }).pierPixels, 0, 'a river pier 175 m up stays');
});

test('a patch of riverbed over the bank limit, dug ground all round it, is dug too (no columns)', async () => {
  const { carveWaterUnderDecks } = await import('../services/beamngWater.js');
  const W = 64; const ws = 64; const heightMap = new Float32Array(W * W).fill(3);
  // a 6 m patch in the river's middle stands 5 m over the water (over the 4 m bank limit); the rest 3 m
  for (let r = 29; r < 35; r++) for (let c = 29; c < 35; c++) heightMap[r * W + c] = 5;
  const rivers = [{ nodes: [[-30, 0, 0, 40, 1], [30, 0, 0, 40, 1]], outline: [true, true] }];
  const grid = { heightMap, width: W, height: W, worldSize: ws, minHeight: 0 };
  const res = carveWaterUnderDecks({ rivers }, grid, () => false);
  const out = Float32Array.from(heightMap); res.apply((idx, v) => { out[idx] = v; });
  assert.ok(out[32 * W + 32] < 0, `the patch is dug: ${out[32 * W + 32]}`);
  // ground over the limit reaching out of the river (a real bank) stays
  const bank = Float32Array.from(heightMap); for (let r = 0; r < 35; r++) for (let c = 29; c < 35; c++) bank[r * W + c] = 5;
  const res2 = carveWaterUnderDecks({ rivers }, { ...grid, heightMap: bank }, () => false);
  const out2 = Float32Array.from(bank); res2.apply((idx, v) => { out2[idx] = v; });
  assert.equal(out2[32 * W + 32], 5, 'a bank joined to the land outside stays');
});

test('on a fine survey the sea floor reaches the quay the survey measured, not the land cover cells', async () => {
  const { lowerSeabed } = await import('../services/beamngWater.js');
  // 1 m grid, 80 m wide; the quay runs diagonally (land where x + y > 0, 1.5 m up); water flat at 0.1 m.
  // The land cover (10 m cells) calls a cell water only when its middle is 8 m or more out from the quay.
  const W = 80; const ws = 80; const hm = new Float32Array(W * W); const N = 8; const lc = new Uint8Array(N * N);
  const xy = (r, c) => [((c / W) - 0.5) * ws, (0.5 - (r + 1) / W) * ws];
  for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) { const [x, y] = xy(r, c); hm[r * W + c] = x + y > 0 ? 1.5 : 0.1; }
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) { const x = (c + 0.5 - N / 2) * 10; const y = (N / 2 - r - 0.5) * 10; lc[r * N + c] = x + y < -8 * Math.SQRT2 ? 80 : 50; }
  // a low street behind the quay, at the water's height but not joined to it flat: stays
  for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) { const [x, y] = xy(r, c); if (x + y > 6 && x + y < 10) hm[r * W + c] = 0.1; }
  const res = lowerSeabed({ heightMap: hm, width: W, height: W, minHeight: 0, worldSize: ws }, { grid: lc, n: N }, 0, { coarse: false });
  const out = Float32Array.from(hm); res.apply((idx, v) => { out[idx] = v; });
  let shelf = 0; let street = 0; let land = 0;
  for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) {
    const [x, y] = xy(r, c); const v = out[r * W + c];
    if (x + y < -1 && x + y > -12 && v > 0.1 - 1e-6) shelf++;        // water within 12 m of the quay left at the surface (the floor slopes gently from the quay: shallow there is meant)
    if (x + y > 6.5 && x + y < 9.5 && v < 0.1 - 1e-6) street++;      // the street lowered
    if (x + y > 1 && (x + y < 6 || x + y > 10) && v !== 1.5) land++;
  }
  assert.equal(shelf, 0, `${shelf} water points beside the quay left at the surface`);
  assert.equal(street, 0, 'the low street behind the quay stays');
  assert.equal(land, 0, 'the quay itself stays');
  // coarse elevation: unchanged by this (no spread)
  const coarse = lowerSeabed({ heightMap: hm, width: W, height: W, minHeight: 0, worldSize: ws }, { grid: lc, n: N }, 0, { coarse: true });
  assert.ok(coarse.pixels <= res.pixels);
});

test('lake beds: water the survey holds at a second level is water; a beach at that height is shore', async () => {
  const { planLakes, carveLakeBeds } = await import('../services/beamngWater.js');
  // a 200 m grid at 1 m, ground at 10 m. A lake 160 x 80 m: most of it recorded at 5 m, its east 40 m dead flat at
  // 6.8 m (flown on another day), and along its south side a beach rising 40 cm a metre to 6.6 m.
  const N = 201; const SIZE = 200;
  const hm = new Float32Array(N * N).fill(10);
  const toPixel = (x, y) => [Math.round((x / SIZE + 0.5) * (N - 1)), Math.round((0.5 - y / SIZE) * (N - 1))];
  const at = (x, y) => { const [c, r] = toPixel(x, y); return hm[r * N + c]; };
  for (let x = -80; x <= 80; x++) for (let y = -40; y <= 40; y++) {
    const [c, r] = toPixel(x, y);
    hm[r * N + c] = x > 40 ? 6.8 : y < -36 ? Math.min(6.8, 5 + (-36 - y) * 0.4) : 5;
  }
  const ring = [[-80, -40], [80, -40], [80, 40], [-80, 40], [-80, -40]];
  const plan = planLakes({ features: [{ type: 'water', tags: { natural: 'water' }, geometry: ring.map(([x, y]) => ({ lat: y, lng: x })) }], toWorld: (lat, lng) => [lng, lat], heightAt: at });
  const level = plan.lakes[0].level;
  assert.ok(Math.abs(level - 5.05) < 0.01, `the level most of the lake has: ${level}`);
  const before = at(0, -39);
  const beds = carveLakeBeds(plan.lakes, { heightMap: hm, width: N, height: N, worldSize: SIZE, minHeight: 0 });
  beds.apply((idx, v) => { hm[idx] = v; });
  assert.ok(at(60, 0) < level - 0.3, `the east arm is under the water now: ${at(60, 0)}`);
  assert.equal(at(0, -39), before, 'the beach stays as surveyed');
  assert.ok(before > level + 0.5, 'and it was over the water');
});

test('lake beds: a lake running off the map leaves the shore at most 1 in 100; one inside the map keeps its hillside slope', async () => {
  const { planLakes, carveLakeBeds } = await import('../services/beamngWater.js');
  // a 400 m grid at 1 m; two lakes at 0 m between hillsides rising 1 in 2: one inside the map, one running off
  // its east edge (a great lake's shore read off a city's seawalls came out 177 m deep at the map's edge)
  const N = 401; const SIZE = 400;
  const boxes = { inside: [-150, -50, -50, 50], off: [100, -60, 260, 60] };
  const hm = new Float32Array(N * N);
  const boxDist = ([x0, y0, x1, y1], x, y) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    const x = (c / (N - 1) - 0.5) * SIZE; const y = (0.5 - r / (N - 1)) * SIZE;
    hm[r * N + c] = 0.5 * Math.min(boxDist(boxes.inside, x, y), boxDist(boxes.off, x, y));
  }
  const toPixel = (x, y) => [Math.round((x / SIZE + 0.5) * (N - 1)), Math.round((0.5 - y / SIZE) * (N - 1))];
  const at = (x, y) => { const [c, r] = toPixel(x, y); return hm[Math.min(N - 1, Math.max(0, r)) * N + Math.min(N - 1, Math.max(0, c))]; };
  const feat = (name, [x0, y0, x1, y1]) => ({ type: 'water', tags: { natural: 'water', name }, geometry: [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map(([x, y]) => ({ lat: y, lng: x })) });
  const plan = planLakes({ features: [feat('inside', boxes.inside), feat('off', boxes.off)], toWorld: (lat, lng) => [lng, lat], heightAt: at });
  const beds = carveLakeBeds(plan.lakes, { heightMap: hm, width: N, height: N, worldSize: SIZE, minHeight: 0 });
  const by = Object.fromEntries(beds.lakes.map((l) => [l.name, l]));
  assert.ok(by.inside.slope > 0.3, `inside: the hillside's slope kept (${by.inside.slope})`);
  assert.ok(by.inside.depth > 5, `inside: deep (${by.inside.depth})`);
  assert.ok(by.off.slope <= 0.01, `off the map: capped (${by.off.slope})`);
  assert.ok(by.off.depth <= 0.5 * 0.01 * by.off.reach + 1e-9 || by.off.depth === 1.5, `off the map: shallow (${by.off.depth})`);
});

import { carveRiverChannels, CHANNEL_BED_MAX_M } from '../services/beamngWater.js';
test('a river on ground with no channel gets one carved: deep in the middle, at the surface at its edges (coverage level, 2026-11-24)', () => {
  // flat ground at 10 m on a 1 m grid, 101 x 101 (world -50..50); a 6 m stream along y = 0, its surface 10.25
  const W = 101; const hm = new Float32Array(W * W).fill(10);
  const grid = { heightMap: hm, width: W, height: W, worldSize: W, minHeight: 0 };
  const rivers = [{ nodes: [[-40, 0, 10.25, 6, 1], [40, 0, 10.25, 6, 1]] }];
  const ch = carveRiverChannels(rivers, grid, (x) => x > 30);   // a road across at x > 30
  assert.ok(ch.pixels > 0);
  const out = Float32Array.from(hm); ch.apply((i, v) => { out[i] = v; });
  const at = (x, y) => { const c = Math.round(x + W / 2); const r = Math.round((0.5 - y / W) * W - 1); return out[r * W + c]; };
  assert.ok(at(0, 0) <= 10.25 - 0.99, `middle at the stream's depth: ${at(0, 0)}`);
  assert.ok(at(0, 2.5) > at(0, 0) && at(0, 2.5) < 10.25, 'rising to the edge');
  assert.equal(at(0, 5), 10, 'outside the ribbon untouched');
  assert.equal(at(35, 0), 10, 'the road kept');
  // a bank far over the water: left
  const hm2 = new Float32Array(W * W).fill(20);
  assert.equal(carveRiverChannels(rivers, { ...grid, heightMap: hm2 }).pixels, 0);
  // never deeper than the cap
  const deep = carveRiverChannels([{ nodes: [[-40, 0, 10.25, 40, 8], [40, 0, 10.25, 40, 8]] }], grid);
  let min = Infinity; deep.apply((i, v) => { min = Math.min(min, v); });
  assert.ok(min >= 10.25 - CHANNEL_BED_MAX_M - 1e-6);
});

import { stillWaterKind } from '../services/beamngWater.js';
test('still water has a kind for its look; fish ponds, wastewater, reflecting pools and salt pans are water now (coverage level, 2026-11-24)', () => {
  assert.equal(stillWaterKind({ natural: 'water', water: 'reservoir' }), 'reservoir');
  assert.equal(stillWaterKind({ landuse: 'reservoir' }), 'reservoir');
  assert.equal(stillWaterKind({ natural: 'water', water: 'pond' }), 'pond');
  assert.equal(stillWaterKind({ natural: 'water', water: 'oxbow' }), 'pond');
  assert.equal(stillWaterKind({ landuse: 'basin' }), 'basin');
  assert.equal(stillWaterKind({ natural: 'water', water: 'reflecting_pool' }), 'reflecting_pool');
  assert.equal(stillWaterKind({ natural: 'water' }), 'lake');
  assert.equal(stillWaterKind({ natural: 'water', water: 'river' }, true), 'river');
  const ring = (x0, y0, s) => [[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s], [x0, y0]].map(([x, y]) => ({ lat: y, lng: x }));
  const { tiles } = planLakes({
    features: ['fishpond', 'wastewater', 'reflecting_pool', 'salt_pool'].map((w, i) => ({ type: 'water', geometry: ring(i * 100, 0, 40), tags: { natural: 'water', water: w } })),
    toWorld: (lat, lng) => [lng, lat], heightAt: () => 10,
  });
  assert.deepEqual([...new Set(tiles.map((t) => t.kind))].sort(), ['fishpond', 'reflecting_pool', 'salt_pool', 'wastewater']);
});

test('a canal or stream mapped only as its outline is water; with its line through it, the line\'s River (coverage level, 2026-11-24)', () => {
  const ring = (x0, y0, w, h) => [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h], [x0, y0]].map(([x, y]) => ({ lat: y, lng: x }));
  const area = { type: 'water', geometry: ring(0, 0, 40, 8), tags: { natural: 'water', water: 'canal' } };
  const plan = (feats) => planLakes({ features: feats, toWorld: (lat, lng) => [lng, lat], heightAt: () => 10 });
  assert.ok(plan([area]).tiles.length > 0, 'outline only: area water');
  const line = { type: 'water', geometry: [{ lat: 4, lng: -5 }, { lat: 4, lng: 45 }], tags: { waterway: 'canal' } };
  assert.equal(plan([area, line]).tiles.length, 0, 'with its line: left to the River');
});

test('a canal outline far wider than a canal, its line through it: the outline is the water (the River leaves it out)', () => {
  const ring = (x0, y0, w, h) => [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h], [x0, y0]].map(([x, y]) => ({ lat: y, lng: x }));
  const area = { type: 'water', geometry: ring(0, 0, 30, 30), tags: { natural: 'water', water: 'canal' } };
  const line = { type: 'water', geometry: [{ lat: 15, lng: -5 }, { lat: 15, lng: 35 }], tags: { waterway: 'canal' } };
  assert.ok(planLakes({ features: [area, line], toWorld: (lat, lng) => [lng, lat], heightAt: () => 10 }).tiles.length > 0);
  // sloping (6 m across it): one level would flood its low end, left to the River
  assert.equal(planLakes({ features: [area, line], toWorld: (lat, lng) => [lng, lat], heightAt: (x) => 10 + x * 0.2 }).tiles.length, 0);
});

test('a dock (waterway=dock area) is standing water (coverage level, 2026-11-24)', () => {
  const ring = (x0, y0, w, h) => [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h], [x0, y0]].map(([x, y]) => ({ lat: y, lng: x }));
  const { tiles } = planLakes({ features: [{ type: 'water', geometry: ring(0, 0, 60, 40), tags: { waterway: 'dock' } }], toWorld: (lat, lng) => [lng, lat], heightAt: () => 10 });
  assert.ok(tiles.length > 0 && tiles.every((t) => t.kind === 'reservoir'));
});

test('a lake planned beforehand (a chunk of a level) keeps the planned level; null skips it; undefined is judged here', () => {
  const pond = { ...ring(box(0, 0, 200, 200), { natural: 'water', water: 'pond' }), id: 'w1' };
  const other = { ...ring(box(400, 0, 600, 200), { natural: 'water', water: 'pond' }), id: 'w2' };
  const loose = ring(box(800, 0, 1000, 200), { natural: 'water', water: 'pond' });
  // (the ground here would put the pond at 10; the plan says 3.5)
  const plan = planLakes({
    features: [pond, other, loose], toWorld, heightAt: () => 10,
    levelOf: (f) => (f.id === 'w1' ? 3.5 : f.id === 'w2' ? null : undefined),
  });
  assert.equal(plan.lakes.length, 2, 'the planned pond and the unkeyed one; the one planned as no water is left out');
  const w1 = plan.lakes.find((lk) => lk.id === 'w1');
  assert.equal(w1.level, 3.5); assert.equal(w1.planned, true);
  const own = plan.lakes.find((lk) => lk.id == null);
  assert.ok(Math.abs(own.level - 10.05) < 1e-9, 'an outline with no id reads its level from the ground'); assert.ok(!own.planned);
  assert.ok(plan.tiles.filter((t) => t.lake === plan.lakes.indexOf(w1)).every((t) => t.z === 3.5));
});

test('a plan made beforehand tells a multipolygon\'s outlines apart: a ribbon river is not standing water for a small ring of the same relation', async () => {
  const { planLakes, planRivers, waterOutlineKey } = await import('../services/beamngWater.js');
  // (lat/lng = metres here) one relation, two outer rings: a 40 m wide, 600 m long river with its waterway line, and
  // a small ring with no line through it (standing water by the outline rule)
  const ringOf = (pts) => [...pts, pts[0]].map(([x, y]) => ({ lat: y, lng: x }));
  const river = { type: 'water', id: 'rel_1', tags: { natural: 'water', water: 'river' }, geometry: ringOf([[-20, -300], [20, -300], [20, 300], [-20, 300]]) };
  const pond = { type: 'water', id: 'rel_1', tags: { natural: 'water', water: 'river' }, geometry: ringOf([[100, 0], [115, 0], [115, 15], [100, 15]]) };
  const line = { type: 'water', id: 5, tags: { waterway: 'river' }, geometry: [{ lat: -300, lng: 0 }, { lat: 0, lng: 0 }, { lat: 300, lng: 0 }] };
  const toWorld = (lat, lng) => [lng, lat]; const heightAt = () => 5;
  assert.notEqual(waterOutlineKey(river), waterOutlineKey(pond), 'two outlines of one relation have their own keys');
  assert.equal(waterOutlineKey({ geometry: river.geometry }), null, 'no id: no key');
  const whole = planLakes({ features: [river, pond, line], toWorld, heightAt });
  assert.deepEqual(whole.lakes.map((l) => l.key), [waterOutlineKey(pond)], 'on the whole map only the small ring is standing water');
  // the plan as a chunk reads it: by the outline's key the river keeps its ribbon; by the id alone it was area water
  const levels = new Map(whole.lakes.map((l) => [l.key, l.level]));
  const levelOf = (f) => { const k = waterOutlineKey(f); return k == null ? undefined : levels.has(k) ? levels.get(k) : null; };
  const inChunk = planLakes({ features: [river, pond, line], toWorld, heightAt, levelOf });
  assert.deepEqual(inChunk.lakes.map((l) => l.key), [waterOutlineKey(pond)]);
  const rivers = planRivers({ features: [river, pond, line], toWorld, heightAt, roads: [], levelOf });
  assert.equal(rivers.rivers.length, 1, 'the river keeps its ribbon');
  assert.ok(!(rivers.stats.nodesInAreaWater > 0), 'none of its nodes left out as inside area water');
});

// mcct 2026-12-16 (Jezioro Pilchowickie, 1 m ground, the lake judged on 2 m cells): single pixels of a boat or a
// pontoon, 2 m over the water, fell between the cells' sample points and stood on in the carved bed as blocks.
test('lake beds: a stray pixel over the water in open water of a big lake is cut with the bed', async () => {
  const { planLakes, carveLakeBeds } = await import('../services/beamngWater.js');
  const N = 2401; const SIZE = 2400;   // 1 m pixels; a lake this big is judged on cells of several pixels
  const hm = new Float32Array(N * N).fill(20);
  const toPixel = (x, y) => [Math.round((x / SIZE + 0.5) * (N - 1)), Math.round((0.5 - y / SIZE) * (N - 1))];
  const at = (x, y) => { const [c, r] = toPixel(x, y); return hm[r * N + c]; };
  for (let x = -1100; x <= 1100; x++) for (let y = -1100; y <= 1100; y++) { const [c, r] = toPixel(x, y); hm[r * N + c] = 5; }
  const strays = [[0, 0], [1, 30], [30, 1], [61, 61], [-200, 3], [-203, -400]];
  for (const [x, y] of strays) { const [c, r] = toPixel(x, y); hm[r * N + c] = 7; }
  // (a real islet, 60 m across, 2 m over the water: stays; so does a small rock 4 m over it)
  for (let x = 470; x <= 530; x++) for (let y = 470; y <= 530; y++) { const [c, r] = toPixel(x, y); hm[r * N + c] = 7.4 - 0.03 * Math.hypot(x - 500, y - 500); }   // (sloping: a dead flat top would be water at a second level)
  for (let x = -600; x <= -590; x++) for (let y = 600; y <= 610; y++) { const [c, r] = toPixel(x, y); hm[r * N + c] = 9; }
  // (a floating jetty in the survey: a flat slab 75 m by 15 m, 0.6 m over the water, water all round it: goes)
  for (let x = 700; x <= 775; x++) for (let y = -300; y <= -285; y++) { const [c, r] = toPixel(x, y); hm[r * N + c] = 5.6; }
  // (a boat moored to the bank: a tongue 2 m wide and 12 m long out from the shore, 1.5 m over the water: goes)
  for (let x = -1100; x <= -1088; x++) for (let y = 200; y <= 201; y++) { const [c, r] = toPixel(x, y); hm[r * N + c] = 6.5; }
  const ring = [[-1100, -1100], [1100, -1100], [1100, 1100], [-1100, 1100], [-1100, -1100]];
  const plan = planLakes({ features: [{ type: 'water', tags: { natural: 'water' }, geometry: ring.map(([x, y]) => ({ lat: y, lng: x })) }], toWorld: (lat, lng) => [lng, lat], heightAt: at });
  const beds = carveLakeBeds(plan.lakes, { heightMap: hm, width: N, height: N, worldSize: SIZE, minHeight: 0 });
  assert.ok(beds.lakes[0].cell > 1, `judged on ${beds.lakes[0].cell} m cells`);
  beds.apply((idx, v) => { hm[idx] = v; });
  const level = plan.lakes[0].level;
  for (const [x, y] of strays) assert.ok(at(x, y) < level - 1, `the stray pixel at ${x}, ${y} still stands: ${at(x, y)} (water ${level})`);
  assert.ok(beds.lakes[0].strays >= 1, 'counted for the log');
  assert.ok(Math.abs(at(500, 500) - 7.4) < 1e-5 && at(520, 500) > level, 'the islet stays');
  assert.equal(at(-595, 605), 9, 'a rock well over the water stays');
  assert.ok(at(740, -292) < level - 1, `the floating jetty's slab still stands: ${at(740, -292)}`);
  assert.ok(beds.lakes[0].islets >= 1, 'the slab counted as an islet taken for water');
  assert.ok(at(-1092, 200) < level, `the tongue at the shore still stands: ${at(-1092, 200)}`);
  assert.equal(at(-1105, 200), 20, 'the bank behind it untouched');
});
