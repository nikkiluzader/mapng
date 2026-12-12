import test from 'node:test';
import assert from 'node:assert/strict';
import { buildClearanceIndex } from '../services/beamngVegetation.js';

test('the clearance index names the strip a point lies on: its centre line point, half width and distance', () => {
  const idx = buildClearanceIndex([{ points: [[0, 0], [100, 0]], half: 4 }, { points: [[0, 30], [100, 30]], half: 2 }]);
  assert.equal(idx(50, 3, 0), true);
  assert.equal(idx(50, 5, 0), false);
  assert.equal(idx(50, 5, 2), true);
  const on = idx.nearest(50, 3, 0);
  assert.ok(on && on.half === 4 && Math.abs(on.d - 3) < 1e-9 && Math.abs(on.px - 50) < 1e-9 && on.py === 0);
  assert.equal(idx.nearest(50, 15, 0), null);
  // (between two strips, within the margin of both: the one whose edge is nearer)
  const near = idx.nearest(50, 20, 20);
  assert.equal(near.half, 2);
  // (on the centre line itself the normal gives the way out)
  const mid = idx.nearest(50, 0, 0);
  assert.ok(Math.abs(Math.hypot(mid.nx, mid.ny) - 1) < 1e-9 && Math.abs(mid.nx) < 1e-9);
});

test('a tapering road is judged by its half at each point, not its widest (a tree in its bed beside the narrow end stays)', () => {
  // 10 m half at x = 0 down to 6 m at x = 40
  const strip = { points: [[0, 0], [40, 0]], half: 10, halfAt: [10, 6] };
  const tapered = buildClearanceIndex([strip]);
  assert.equal(tapered(35, 8, 0), false, 'beside the narrow end: off the asphalt');
  assert.equal(tapered(35, 6, 0), true, 'on it');
  assert.equal(tapered(5, 9, 0), true, 'the wide end as before');
  assert.equal(tapered.nearest(35, 8, 0), null);
  assert.ok(Math.abs(tapered.nearest(20, 7, 0).half - 8) < 1e-9, 'the half where the point is');
  const plain = buildClearanceIndex([{ points: strip.points, half: 10 }]);
  assert.equal(plain(35, 8, 0), true, 'no halfAt: the one half');
});
