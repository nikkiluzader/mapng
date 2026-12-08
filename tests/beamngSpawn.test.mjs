// findRoadSpawn (services/beamngSpawn.js): the spawn near a given middle, with a score a chunked level can choose by.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findRoadSpawn } from '../services/beamngSpawn.js';

const road = (y, x0, x1, highway = 'residential') => ({ highway, half: 3, oneWay: true, nodes: Array.from({ length: Math.round((x1 - x0) / 5) + 1 }, (_, i) => [x0 + i * 5, y, 0]) });

test('the spawn is the road node nearest the grid\'s middle, as before, and says how good it is', () => {
  const s = findRoadSpawn([road(40, -100, 100), road(-300, -100, 100)], () => 0);
  assert.deepEqual(s.position.slice(0, 2), [0, 40]); assert.equal(s.score, 40);
});
test('a chunk asks for the spawn near the level\'s middle, which is not its own grid\'s', () => {
  const roads = [road(40, -100, 100), road(-300, -100, 100)];
  const s = findRoadSpawn(roads, () => 0, () => false, { centre: [60, -310] });
  assert.deepEqual(s.position.slice(0, 2), [60, -300]); assert.equal(s.score, 10);
  // (the road class's penalty is in the score: a service road beside the middle loses to a street farther off)
  const t = findRoadSpawn([road(-305, -100, 100, 'service'), road(-200, -100, 100)], () => 0, () => false, { centre: [60, -310] });
  assert.deepEqual(t.position.slice(0, 2), [60, -200]); assert.equal(t.score, 110);
});
