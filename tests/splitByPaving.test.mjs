import test from 'node:test';
import assert from 'node:assert/strict';

import { splitByPaving } from '../services/beamngSidewalks.js';

// The user, 2026-12-14 (Kaunas, Taikos pr.): a walk mapped in paving stones 5 m from the kerb, the paved band between
// them plain slab; each 4 m triangle took one paving by its middle, and the edge between the two was teeth 4 m long.
const area = ([a, b, c]) => Math.abs((b[0][0] - a[0][0]) * (c[0][1] - a[0][1]) - (c[0][0] - a[0][0]) * (b[0][1] - a[0][1])) / 2;
const corner = (x, y) => [[x, y, 0.1 * x], [x / 2, y / 2]];

test('a slab triangle is cut along the edge of the stone laid there', () => {
  // stone on the far side of the line y = 0.37 x + 1.1 (a street at an angle to the grid)
  const paveAt = (x, y) => (y > 0.37 * x + 1.1 ? 'pavers' : null);
  const tri = [corner(0, 0), corner(4, 0), corner(4, 4)];
  const pieces = splitByPaving(...tri, paveAt);
  assert.ok(pieces.length > 2);
  assert.ok(Math.abs(pieces.reduce((n, p) => n + area(p.tri), 0) - 8) < 1e-9, 'the pieces cover the triangle');
  // each piece lies on its own side of the line, within 2 cm
  for (const p of pieces) for (const [[x, y]] of p.tri) {
    const off = (y - (0.37 * x + 1.1)) / Math.hypot(0.37, 1);
    assert.ok(p.set === 'pavers' ? off > -0.02 : off < 0.02, `${p.set} corner ${off.toFixed(3)} m over the line`);
  }
  // new corners carry the triangle's own height and uv (z = 0.1 x, uv = xy / 2)
  for (const p of pieces) for (const [[x, y, z], [u, v]] of p.tri) { assert.ok(Math.abs(z - 0.1 * x) < 1e-9); assert.ok(Math.abs(u - x / 2) < 1e-9 && Math.abs(v - y / 2) < 1e-9); }
});

test('a triangle all in one paving stays whole', () => {
  assert.equal(splitByPaving(corner(0, 0), corner(4, 0), corner(4, 4), () => 'bricks').length, 1);
  assert.equal(splitByPaving(corner(0, 0), corner(4, 0), corner(4, 4), () => null)[0].set, null);
});
