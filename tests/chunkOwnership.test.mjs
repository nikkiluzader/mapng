// A chunked map builds each building mesh once: by the chunk whose core holds its ring's middle
// (services/beamngBuildings.js ringOwned). Two neighbouring chunks' cores share an edge and overlap by a margin in
// their windows; every ring in the overlap must be owned by exactly one of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ringOwned } from '../services/beamngBuildings.js';

// two chunks of a 4096 map at 1 m: cores 2048 wide, windows 2176 (a 128 px margin on the inner side)
const west = { core: [0, 0, 2048, 2048], N: 2176, sq: 1 };     // window x 0..2176 of the map, centre at map x 1088
const east = { core: [128, 0, 2176, 2048], N: 2176, sq: 1 };   // window x 1920..4096, centre at map x 3008
const inWest = (mx, my) => [mx - 1088, 1088 - my];              // map px -> the chunk's own metres
const inEast = (mx, my) => [mx - 3008, 1088 - my];

test('a map in one piece owns every ring', () => {
  assert.equal(ringOwned(null, [[1e6, -1e6]]), true);
});

test('a ring in the seam band is owned by exactly one chunk', () => {
  for (let mx = 1930; mx <= 2166; mx += 0.37) {
    const ringMap = [[mx - 6, 500], [mx + 6, 500], [mx + 6, 512], [mx - 6, 512]];
    const a = ringOwned(west, ringMap.map(([x, y]) => inWest(x, y)));
    const b = ringOwned(east, ringMap.map(([x, y]) => inEast(x, y)));
    assert.equal(a !== b, true, `map x ${mx}: west ${a}, east ${b}`);
    assert.equal(a, mx < 2048);
  }
});

test('the middle decides, not where most of the ring lies', () => {
  // a long building reaching 100 m into the east chunk with its middle 1 m west of the seam
  const ringMap = [[1946, 100], [2148, 100], [2148, 110], [1946, 110]];
  assert.equal(ringOwned(west, ringMap.map(([x, y]) => inWest(x, y))), true);
  assert.equal(ringOwned(east, ringMap.map(([x, y]) => inEast(x, y))), false);
});
