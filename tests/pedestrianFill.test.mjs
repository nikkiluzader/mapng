// A pedestrian street paved up to its building walls (services/pedestrianFill.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { indexWalls, rayToWall, wallReach, fillBands, FILL_TUCK_M, FILL_EXTRA_M, FILL_END_W_M } from '../services/pedestrianFill.js';

const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
// a street along y = 0 heading east, half width 3.5
const street = Array.from({ length: 21 }, (_, i) => [i * 2, 0]);

test('rayToWall finds the first wall along the ray, or none', () => {
  const w = indexWalls([box(0, 5, 40, 15)]);
  assert.ok(Math.abs(rayToWall(w, 10, 0, 0, 1, 10) - 5) < 1e-9);
  assert.equal(rayToWall(w, 10, 0, 0, -1, 10), null);
  assert.equal(rayToWall(w, 10, 0, 0, 1, 4), null);
});

test('the paving reaches each wall within reach, tucked under it; no wall keeps the edge', () => {
  const w = indexWalls([box(-5, 5, 50, 15), box(-5, -30, 50, -20)]);
  const r = wallReach(street, 3.5, w);
  assert.ok(Math.abs(r[10].left - (5 + FILL_TUCK_M)) < 1e-9);
  assert.equal(r[10].right, 3.5);            // that wall is 20 m off: beyond 3.5 + FILL_EXTRA_M
  assert.ok(20 > 3.5 + FILL_EXTRA_M);
});

test('a wall inside the street, or right on its edge, adds nothing', () => {
  const r = wallReach(street, 3.5, indexWalls([box(-5, 3, 50, 15)]));
  assert.equal(r[10].left, 3.5);
  const r2 = wallReach(street, 3.5, indexWalls([box(-5, 3.55, 50, 15)]));
  assert.equal(r2[10].left, 3.5);
});

test('a lone node at a gap between two shops takes its neighbours’ reach', () => {
  // two buildings with a 1 m gap round x = 20 (node 10)
  const r = wallReach(street, 3.5, indexWalls([box(-5, 5, 19.5, 15), box(20.5, 6, 50, 15)]));
  assert.ok(Math.abs(r[10].left - (5 + FILL_TUCK_M)) < 1e-9);
});

test('fillBands runs only where the reach passes the edge, tapering in and out', () => {
  const w = indexWalls([box(10, 5, 30, 15)]);
  const reach = wallReach(street, 3.5, w);
  const bands = fillBands(street, 3.5, reach, 1);
  assert.equal(bands.length, 1);
  const b = bands[0];
  // (a hair wide at the ends, never 0: the game and the level lint want every node wider than 0)
  assert.equal(b.width(0), FILL_END_W_M);
  assert.equal(b.width(b.nodes.length - 1), FILL_END_W_M);
  const mid = Math.floor(b.nodes.length / 2);
  assert.ok(Math.abs(b.width(mid) - (5 + FILL_TUCK_M - 3.5 + 0.04)) < 1e-9);
  // its centre half-way between the street's edge and the wall, on the left
  assert.ok(Math.abs(b.offset(mid) - (3.5 - 0.02 + (5 + FILL_TUCK_M - 3.5) / 2)) < 1e-9);
  assert.equal(fillBands(street, 3.5, reach, -1).length, 0);
});
