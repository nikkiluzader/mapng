// Sidewalks with no kerb on the road's plane (services/kerblessSidewalks.js; decision 2026-12-04).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeJoinTest, splitByJoin, isNoKerb, roadSurface } from '../services/kerblessSidewalks.js';

// an east-west street along y = 0, 8 m wide (half 4), asphalt
const street = { nodes: [[-100, 0], [100, 0]], half: 4, tags: { highway: 'residential' } };
const north = (kerb) => ({ pts: [[-100, 4], [100, 4]], kerb });

test('a flush kerb line between an asphalt sidewalk and the road joins it, on the road side', () => {
  const join = makeJoinTest([street], [north('flush')]);
  // a 2 m sidewalk centred at y = 5, heading east: the road lies to its right (-1)
  assert.equal(join(0, 5, 1, 0, 1, 'asphalt', undefined), -1);
  // heading west, the road is on its left
  assert.equal(join(0, 5, -1, 0, 1, 'asphalt', undefined), 1);
});

test('a raised or untagged kerb line keeps it apart; so does no kerb data at all', () => {
  assert.equal(makeJoinTest([street], [north('raised')])(0, 5, 1, 0, 1, 'asphalt'), 0);
  assert.equal(makeJoinTest([street], [north('')])(0, 5, 1, 0, 1, 'asphalt'), 0);
  assert.equal(makeJoinTest([street], [])(0, 5, 1, 0, 1, 'asphalt'), 0);
});

test("the way's own kerb=no joins it when no kerb line says otherwise", () => {
  assert.equal(makeJoinTest([street], [])(0, 5, 1, 0, 1, 'asphalt', 'no'), -1);
  assert.equal(makeJoinTest([street], [north('raised')])(0, 5, 1, 0, 1, 'asphalt', 'no'), 0);
});

test('another surface, a gap or a crossing direction keeps it apart', () => {
  const join = makeJoinTest([street], [north('flush')]);
  assert.equal(join(0, 5, 1, 0, 1, 'concrete'), 0);
  assert.equal(join(0, 5, 1, 0, 1, ''), 0);
  assert.equal(join(0, 11, 1, 0, 1, 'asphalt'), 0);       // 6 m off the road's edge
  assert.equal(join(0, 5, 0, 1, 1, 'asphalt'), 0);        // running across the road
  // a concrete street and a concrete sidewalk: the same surface
  assert.equal(makeJoinTest([{ ...street, tags: { surface: 'concrete' } }], [north('no')])(0, 5, 1, 0, 1, 'concrete'), -1);
});

test('splitByJoin cuts a sidewalk into joined and raised stretches, short ones taking their neighbours', () => {
  const nodes = Array.from({ length: 21 }, (_, i) => [i * 5, 5]);
  const parts = splitByJoin(nodes, (x) => (x >= 40 && x <= 70 ? -1 : 0));
  assert.deepEqual(parts.map((p) => p.side), [0, -1, 0]);
  assert.equal(parts[1].nodes[0][0], 40);
  // the stretches meet: each ends where the next starts
  assert.equal(parts[0].nodes.at(-1)[0], parts[1].nodes[0][0]);
  // a 1-node blip is no stretch of its own
  assert.deepEqual(splitByJoin(nodes, (x) => (x === 50 ? -1 : 0)).map((p) => p.side), [0]);
});

test('helpers', () => {
  assert.equal(roadSurface({}), 'asphalt');
  assert.equal(roadSurface({ surface: 'Concrete' }), 'concrete');
  assert.ok(isNoKerb('flush') && isNoKerb(' no ') && !isNoKerb('lowered') && !isNoKerb(undefined));
});
