import test from 'node:test';
import assert from 'node:assert/strict';
import { roundPavedAreas, roundRing, isPavedOutline, MAX_CUT_M } from '../services/areaCurves.js';

const LAT = 54.9; const LNG = 23.9;
const kx = 111320 * Math.cos((LAT * Math.PI) / 180); const ky = 111132;
const ll = ([x, y]) => ({ lat: LAT + y / ky, lng: LNG + x / kx });
const xy = (p) => [(p.lng - LNG) * kx, (p.lat - LAT) * ky];
const ring = (pts) => { const r = pts.map(ll); r.push({ ...r[0] }); return r; };
const circle = (n, R, cx = 0, cy = 0) => Array.from({ length: n }, (_, i) => [cx + R * Math.cos((2 * Math.PI * i) / n), cy + R * Math.sin((2 * Math.PI * i) / n)]);
const square = (s, x0 = 0, y0 = 0) => [[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s]];

test('which areas are paved outlines', () => {
  const g = ring(square(10));
  assert.ok(isPavedOutline({ tags: { highway: 'pedestrian', area: 'yes' }, geometry: g }));
  assert.ok(isPavedOutline({ tags: { 'area:highway': 'footway' }, geometry: g }));
  assert.ok(isPavedOutline({ tags: { place: 'square' }, geometry: g }));
  assert.ok(!isPavedOutline({ tags: { 'area:highway': 'service' }, geometry: g }), 'road outlines: road widths are measured from them');
  assert.ok(!isPavedOutline({ tags: { 'area:highway': 'traffic_island' }, geometry: g }));
  assert.ok(!isPavedOutline({ tags: { highway: 'footway' }, geometry: g }), 'a closed footway line is a loop, not an area');
});

test('a circle mapped with 9 points becomes round, within MAX_CUT_M of its corners; a square keeps its corners', () => {
  const c = roundRing(ring(circle(9, 4)));
  assert.equal(c.rounded, 9);
  assert.ok(c.ring.length > 40);
  const radii = c.ring.map(xy).map(([x, y]) => Math.hypot(x, y));
  assert.ok(Math.max(...radii) <= 4 + 1e-6 && Math.min(...radii) > 4 - MAX_CUT_M, `radii ${Math.min(...radii)}..${Math.max(...radii)}`);
  const s = roundRing(ring(square(20)));
  assert.equal(s.rounded, 0); assert.equal(s.ring.length, 5);
});

test('a sharp corner stays; a 60-degree corner rounds only within a curve', () => {
  // (a triangle: 120-degree turns, kept)
  assert.equal(roundRing(ring([[0, 0], [20, 0], [10, 17]])).rounded, 0);
  // (a hexagon: every corner turns 60 degrees beside another: a curve)
  assert.equal(roundRing(ring(circle(6, 10))).rounded, 6);
  // (one 60-degree corner between straight sides and right angles: kept)
  assert.equal(roundRing(ring([[0, 0], [30, 0], [30, 10], [10, 10]])).rounded, 0);
});

test('a corner on a building or where a path joins stays; grass along the same edge takes the same curve', () => {
  const pts = circle(10, 12);
  const square = { id: 's', tags: { highway: 'pedestrian', area: 'yes' }, geometry: ring(pts) };
  // (grass sharing the arc from corner 2 to corner 5, then away from the square)
  const grassPts = [pts[2], pts[3], pts[4], pts[5], [pts[5][0] * 2, pts[5][1] * 2], [pts[2][0] * 2, pts[2][1] * 2]];
  const grass = { id: 'g', tags: { landuse: 'grass' }, geometry: ring(grassPts.reverse()) };
  const path = { id: 'p', tags: { highway: 'footway' }, geometry: [ll(pts[7]), ll([pts[7][0] * 3, pts[7][1] * 3])] };
  const bldg = { id: 'b', tags: { building: 'yes' }, geometry: ring([pts[0], [30, -3], [30, 3]]) };
  const { features, stats } = roundPavedAreas([square, grass, path, bldg]);
  const [s2, g2, p2, b2] = features;
  assert.equal(p2, path); assert.equal(b2, bldg);
  const has = (r, p) => r.some((q) => q.lat === ll(p).lat && q.lng === ll(p).lng);
  assert.ok(has(s2.geometry, pts[7]) && has(s2.geometry, pts[0]), 'the path end and the building corner stay');
  assert.ok(has(s2.geometry, pts[2]) && has(s2.geometry, pts[5]), 'where the grass parts from the square: stays');
  assert.ok(!has(s2.geometry, pts[3]) && !has(s2.geometry, pts[4]), 'inside the shared edge: rounded');
  assert.notEqual(g2, grass); assert.equal(stats.neighbours, 1);
  // (every point of the grass's rounded stretch lies on the square's outline)
  const sq = new Set(s2.geometry.map((p) => `${p.lat},${p.lng}`));
  const onSquare = g2.geometry.filter((p) => sq.has(`${p.lat},${p.lng}`)).length;
  assert.ok(onSquare >= 10, `${onSquare} shared points`);
  assert.ok(stats.areas === 1 && stats.corners >= 6);
});

test('no paved areas: the same list back', () => {
  const list = [{ tags: { building: 'yes' }, geometry: ring(square(5)) }];
  assert.equal(roundPavedAreas(list).features, list);
});

test('a wall drawn along the curved edge takes the same curve, its ends stay (thecoachtoma\'s fountain square)', () => {
  const pts = circle(10, 12);
  const square = { id: 's', tags: { highway: 'pedestrian', area: 'yes' }, geometry: ring(pts) };
  const wall = { id: 'w', tags: { barrier: 'retaining_wall' }, geometry: [pts[2], pts[3], pts[4], pts[5], pts[6]].map(ll) };
  const basin = { id: 'b', tags: { landuse: 'basin', barrier: 'retaining_wall' }, geometry: ring([pts[6], pts[5], pts[4], pts[3], pts[2], [0, -30]]) };
  const { features, stats } = roundPavedAreas([square, wall, basin]);
  const [s2, w2, b2] = features;
  const has = (r, p) => r.some((q) => q.lat === ll(p).lat && q.lng === ll(p).lng);
  assert.ok(!has(s2.geometry, pts[4]), 'the edge under the wall rounds');
  assert.notEqual(w2, wall); assert.notEqual(b2, basin); assert.equal(stats.neighbours, 2);
  assert.deepEqual(w2.geometry[0], wall.geometry[0]); assert.deepEqual(w2.geometry[w2.geometry.length - 1], wall.geometry[wall.geometry.length - 1]);
  const sq = new Set(s2.geometry.map((p) => `${p.lat},${p.lng}`));
  assert.ok(w2.geometry.every((p) => sq.has(`${p.lat},${p.lng}`)), 'every point of the wall lies on the square\'s outline');
});
