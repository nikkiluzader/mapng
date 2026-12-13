import test from 'node:test';
import assert from 'node:assert/strict';
import { clipFeaturesToBounds } from '../services/osm.js';
import { drivableRoads, routeAlongRoads, roadsOfEarlierRead } from '../services/roadPick.js';

// A winding road (one OSM way) that leaves the first box read and comes back into it: the read cuts it into pieces
// numbered per read. A second, bigger read numbers its pieces afresh, so the same id is another stretch of the way.
// (glitter_shitter, Discord 2026-12-13: Road mode, "No way along the roads to there" on a road that had routed before.)
const way = { id: 7, type: 'road', tags: { highway: 'secondary', name: 'Valley road' }, geometry: [
  { lat: 0.001, lng: 0.001 }, { lat: 0.001, lng: 0.004 }, { lat: 0.001, lng: 0.012 }, { lat: 0.004, lng: 0.012 },
  { lat: 0.004, lng: 0.004 }, { lat: 0.004, lng: 0.001 }, { lat: 0.008, lng: 0.001 }, { lat: 0.008, lng: 0.02 },
] };
const boxA = { north: 0.006, south: 0, west: 0, east: 0.008 };       // the way leaves by the east edge and comes back
const boxB = { north: 0.01, south: 0.003, west: 0, east: 0.03 };     // read later: its piece 0 is another stretch
const roadsIn = (box) => drivableRoads(clipFeaturesToBounds([way], box));

test('Road mode: a box read again routes over its own roads, not a list merged by id', () => {
  const a = roadsIn(boxA); const b = roadsIn(boxB);
  assert.ok(a.length >= 2, 'the first box holds two pieces of the way');
  assert.ok(a.some((r) => b.some((q) => q.id === r.id)), 'both reads number a piece with the same id');
  const from = { lat: 0.001, lng: 0.002 }; const to = { lat: 0.001, lng: 0.007 };
  // the old way: one copy per id, the longer kept
  const byId = new Map(); const len = (r) => r.pts.length;
  for (const r of [...a, ...b]) { const o = byId.get(r.id); if (!o || len(r) > len(o) || r.pts.at(-1).lng > o.pts.at(-1).lng) byId.set(r.id, r); }
  const merged = [...byId.values()];
  const reads = [{ ...boxA, roads: a }, { ...boxB, roads: b }];
  const inner = { north: 0.003, south: 0.0005, west: 0.0005, east: 0.0075 };
  const again = roadsOfEarlierRead(reads, inner);
  assert.equal(again, a);
  assert.ok(routeAlongRoads(again, from, to, { name: 'Valley road', highway: 'secondary' })?.length >= 2, 'routes over the box\'s own roads');
  assert.equal(roadsOfEarlierRead(reads, { north: 0.02, south: 0, west: 0, east: 0.01 }), null);   // not inside any read
  assert.ok(merged.length < a.length + b.length);   // (what was lost before)
});
