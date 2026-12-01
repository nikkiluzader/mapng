// A hipped roof on any footprint from its straight skeleton (services/roofSkeleton.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { skeletonRoof, tidyRing } from '../services/roofSkeleton.js';

const area = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i]; const q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) / 2; };

test('a rectangle: four faces, the ridge half the width in, the faces cover it exactly', () => {
  const r = skeletonRoof([[0, 0], [12, 0], [12, 8], [0, 8]]);
  assert.equal(r.faces.length, 4); assert.ok(Math.abs(r.maxD - 4) < 1e-9);
  assert.ok(Math.abs(r.faces.reduce((s, f) => s + area(f.pts), 0) - 96) < 1e-6);
  // every face starts on its own wall, at the eaves
  for (const f of r.faces) assert.ok(f.pts.filter((p) => p[2] < 1e-9).length >= 2);
});

test('a house with a slanted wall and a step: one face per wall, covering the footprint', () => {
  const ring = [[500, 200], [514, 200], [517, 206], [514, 210], [508, 210], [508, 213], [500, 213]];
  const r = skeletonRoof(ring);
  assert.ok(r); assert.equal(r.faces.length, 7);
  assert.ok(Math.abs(r.faces.reduce((s, f) => s + area(f.pts), 0) - area(ring)) < 0.01 * area(ring));
  assert.ok(r.maxD > 3 && r.maxD < 8);
});

test('a courtyard: the roof falls to the yard too', () => {
  const r = skeletonRoof([[0, 0], [20, 0], [20, 20], [0, 20]], [[[6, 6], [14, 6], [14, 14], [6, 14]]]);
  assert.ok(r); assert.equal(r.faces.length, 8); assert.ok(Math.abs(r.maxD - 3) < 1e-6);
});

test('mapping noise is tidied: a closing point, a doubled point, a point on a straight wall', () => {
  const t = tidyRing([[0, 0], [6, 0], [12, 0], [12, 8], [12, 8.01], [0, 8], [0, 0]]);
  assert.equal(t.length, 4); assert.ok(Math.abs(area(t) - 96) < 0.1);
  assert.equal(skeletonRoof([[0, 0], [6, 0], [12, 0], [12, 8], [12, 8.01], [0, 8], [0, 0]]).faces.length, 4);
});

test('nothing for a sliver, or a footprint with too many points', () => {
  assert.equal(skeletonRoof([[0, 0], [1, 0], [0.5, 0.01]]), null);
  const many = Array.from({ length: 90 }, (_, i) => [Math.cos(i / 90 * 2 * Math.PI) * 20, Math.sin(i / 90 * 2 * Math.PI) * 20]);
  assert.equal(skeletonRoof(many), null);
});

test('gabled ends: a rectangle\'s two hips stand up into gables, the slopes run on to the end walls', async () => {
  const { gableEnds } = await import('../services/roofSkeleton.js');
  const sk = skeletonRoof([[0, 0], [20, 0], [20, 8], [0, 8]]);
  const g = gableEnds(sk);
  assert.equal(g.gables, 2);
  const ends = g.faces.filter((f) => f.gable);
  for (const f of ends) { assert.equal(f.pts.length, 3); assert.ok(Math.abs(f.pts[2][2] - 4) < 1e-6); assert.ok(Math.abs(f.pts[2][1] - 4) < 1e-6); assert.ok(f.pts[2][0] < 1e-6 || Math.abs(f.pts[2][0] - 20) < 1e-6); }
  // the two long slopes now cover the whole footprint between them
  const area = (pts) => Math.abs(pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
  const slopes = g.faces.filter((f) => !f.gable).reduce((s, f) => s + area(f.pts), 0);
  assert.ok(Math.abs(slopes - 160) < 1e-6, `slopes cover ${slopes}`);
  // a square's pyramid (one top over four walls) keeps its hips
  assert.equal(gableEnds(skeletonRoof([[0, 0], [8, 0], [8, 8], [0, 8]])).gables, 0);
});
