// How far past a street's edge its mapped sidewalks reach (services/beamngSidewalks.js footwayReach).
import test from 'node:test';
import assert from 'node:assert/strict';
import { footwayReach } from '../services/beamngSidewalks.js';

const cw = { owner: 1, half: 4, nodes: Array.from({ length: 11 }, (_, i) => [i * 10, 0]) };

test('a mapped sidewalk along the street: its outer edge past the street’s edge', () => {
  const r = footwayReach([cw], [{ nodes: [[0, 6], [100, 6]], width: 2 }]);
  assert.ok(Math.abs(r.get(cw) - 3) < 1e-9);       // 6 + 1 - 4
});

test('the farther of two, either side; none too far out or running across', () => {
  const r = footwayReach([cw], [{ nodes: [[0, 6], [100, 6]], width: 2 }, { nodes: [[0, -7.5], [100, -7.5]], width: 1 }]);
  assert.ok(Math.abs(r.get(cw) - 4) < 1e-9);       // 7.5 + 0.5 - 4
  assert.equal(footwayReach([cw], [{ nodes: [[0, 15], [100, 15]], width: 2 }]).has(cw), false);
  assert.equal(footwayReach([cw], [{ nodes: [[50, -20], [50, 20]], width: 2 }]).has(cw), false);
  assert.equal(footwayReach([cw], []).size, 0);
});
