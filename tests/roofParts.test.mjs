// A house that is not one rectangle gets a main roof and a cross gable per wing (services/roofParts.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { roofParts } from '../services/roofParts.js';
import { orientedBox, planBuilding } from '../services/beamngBuildings.js';

const turn = (ring, deg, dx = 0, dy = 0) => { const a = (deg * Math.PI) / 180; return ring.map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a) + dx, x * Math.sin(a) + y * Math.cos(a) + dy]); };
// an L: a 14 x 7 m body with a 6 x 6 m wing on one long side, at one end
const L = [[0, 0], [14, 0], [14, 7], [6, 7], [6, 13], [0, 13]];
// a T: a 16 x 6 m bar with a 5 m wide, 7 m deep stem in the middle of one side
const T = [[0, 0], [16, 0], [16, 6], [10.5, 6], [10.5, 13], [5.5, 13], [5.5, 6], [0, 6]];
const U = [[0, 0], [18, 0], [18, 12], [13, 12], [13, 6], [5, 6], [5, 12], [0, 12]];
const near = (a, b, tol = 0.05) => Math.abs(a - b) <= tol;

for (const deg of [0, 27, 90, -63]) {
  test(`an L turned ${deg} degrees: the long body, and one wing whose ridge runs into the main ridge`, () => {
    const ring = turn(L, deg, 100, -40); const p = roofParts(ring, orientedBox(ring), 30);
    assert.ok(p, 'parts found');
    assert.ok(near(p.main.length, 14) && near(p.main.width, 7), `main ${p.main.length} x ${p.main.width}`);
    assert.equal(p.wings.length, 1);
    const w = p.wings[0];
    // (6 m of wing beyond the body, and 3.5 m in to the body's ridge)
    assert.ok(near(w.width, 6) && near(w.length, 9.5), `wing ${w.length} x ${w.width}`);
    // the wing's ridge at right angles to the main one
    assert.ok(Math.abs(w.ux * p.main.ux + w.uy * p.main.uy) < 1e-6);
    assert.ok(p.cover > 0.99);
    // not higher than the main roof
    assert.ok(Math.tan((w.pitch * Math.PI) / 180) * w.width / 2 <= Math.tan((30 * Math.PI) / 180) * p.main.width / 2 + 1e-9);
  });
}

test('a T: one wing; a U: two', () => {
  const t = roofParts(T, orientedBox(T), 32); assert.equal(t.wings.length, 1); assert.ok(near(t.main.length, 16) && near(t.wings[0].width, 5) && near(t.wings[0].length, 10));
  const u = roofParts(U, orientedBox(U), 32); assert.equal(u.wings.length, 2); assert.ok(near(u.main.length, 18) && near(u.main.width, 6));
});

test('a wing wider than the body gets a flatter roof, no higher than the main one', () => {
  const ring = [[0, 0], [20, 0], [20, 5], [14, 5], [14, 11], [6, 11], [6, 5], [0, 5]];   // a 20 x 5 body, an 8 m wide wing
  assert.ok(roofParts(ring, orientedBox(ring), 35).wings[0].pitch < 35);
  const p = roofParts(ring, orientedBox(ring), 35);
  const mainRise = Math.tan((35 * Math.PI) / 180) * p.main.width / 2;
  for (const w of p.wings) { assert.ok(w.pitch <= 35); assert.ok(Math.tan((w.pitch * Math.PI) / 180) * w.width / 2 <= mainRise + 1e-9); }
});

test('not for these: a plain rectangle, a slanted wall, a shallow bump only', () => {
  const rect = [[0, 0], [12, 0], [12, 8], [0, 8]]; assert.equal(roofParts(rect, orientedBox(rect), 30), null);
  const slant = [[0, 0], [14, 0], [14, 7], [9, 10], [6, 13], [0, 13]]; assert.equal(roofParts(slant, orientedBox(slant), 30), null);
  const bump = [[0, 0], [14, 0], [14, 7], [9, 7], [9, 8.2], [5, 8.2], [5, 7], [0, 7]]; assert.equal(roofParts(bump, orientedBox(bump), 30), null);
});

test('an L-shaped house is planned with a pitched roof when its parts take one; a block stays as it was', () => {
  const at = { area: 134, seed: 'way/9', lat: 29.89, lon: -81.31, rectFill: 0.74 };
  assert.equal(planBuilding({ building: 'house' }, at).roof, 'flat');
  assert.notEqual(planBuilding({ building: 'house' }, { ...at, multiRoof: true }).roof, 'flat');
  assert.equal(planBuilding({ building: 'apartments' }, { ...at, area: 900, multiRoof: true }).roof, 'flat');
  // (a mapped flat roof stays flat)
  assert.equal(planBuilding({ building: 'house', 'roof:shape': 'flat' }, { ...at, multiRoof: true }).roof, 'flat');
});

test('a wing hanging past the body\'s corner keeps its own rectangle: its roof is not carried through the open air', () => {
  // a 12 x 6 body; a 7 m wide wing on its long side that sticks out 3 m past the body's end
  const ring = [[0, 0], [12, 0], [12, 6], [15, 6], [15, 12], [8, 12], [8, 6], [0, 6]];
  const p = roofParts(ring, orientedBox(ring), 30);
  assert.ok(p && p.wings.length === 1);
  const w = p.wings[0];
  assert.ok(near(w.width * w.length, 42), `wing ${w.length} x ${w.width}: the 7 x 6 m it stands on, no more`);
  assert.equal(w.joined, false);
  const l = roofParts(L, orientedBox(L), 30); assert.equal(l.wings[0].joined, true);
});

test('an L whose smallest box lies askew to its walls is still read along its walls', () => {
  // a long thin L: the smallest box round its hull is turned off the walls
  const ring = turn([[0, 0], [20, 0], [20, 4], [4, 4], [4, 18], [0, 18]], 20);
  const box = orientedBox(ring);
  const p = roofParts(ring, box, 30);
  assert.ok(p && p.wings.length === 1, 'parts found');
  assert.ok(near(p.main.width, 4) && near(p.wings[0].width, 4));
});
