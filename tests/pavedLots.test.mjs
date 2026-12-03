import test from 'node:test';
import assert from 'node:assert/strict';

import { buildPlazaMeshes, isPavedLot, plazaSurface } from '../services/plazas.js';

const ring = (x0, y0, x1, y1) => [{ lat: y0, lng: x0 }, { lat: y0, lng: x1 }, { lat: y1, lng: x1 }, { lat: y1, lng: x0 }, { lat: y0, lng: x0 }];
const lot = (tags) => ({ type: 'landuse', tags: { amenity: 'parking', ...tags }, geometry: ring(0, 0, 1, 1) });

test('a surface car park laid in stone or brick is paved like a square (thecoachtoma, Kaunas, 2026-12-03)', () => {
  assert.equal(isPavedLot(lot({ parking: 'surface', surface: 'paving_stones' })), true);
  assert.equal(isPavedLot(lot({ surface: 'sett' })), true, 'parking=* untagged: a surface car park');
  assert.equal(isPavedLot(lot({ surface: 'bricks' })), true);
  assert.equal(isPavedLot(lot({ surface: 'paving_stones:30' })), true);
  // asphalt, concrete, gravel and untagged stay the ground's paint; decks, garages and underground are not ground
  for (const surface of ['asphalt', 'concrete', 'gravel', 'grass_paver', undefined]) assert.equal(isPavedLot(lot({ surface })), false, String(surface));
  for (const parking of ['multi-storey', 'underground', 'rooftop', 'street_side']) assert.equal(isPavedLot(lot({ parking, surface: 'paving_stones' })), false, parking);
  assert.equal(isPavedLot(lot({ surface: 'paving_stones', layer: '-1' })), false);
  assert.equal(isPavedLot({ tags: { amenity: 'parking', surface: 'paving_stones' }, geometry: ring(0, 0, 1, 1).slice(0, 3) }), false, 'no area');
  assert.equal(plazaSurface('paving_stones'), 'pavers');
});

test('a stone car park overlapping a pedestrian square is cut round it (no two surfaces in one place)', () => {
  const sq = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const area = (res) => res.meshes.reduce((n, m) => {
    const p = m.geometry.getAttribute('position').array; let a = 0;
    for (let i = 0; i < p.length; i += 9) a += Math.abs((p[i + 3] - p[i]) * (p[i + 7] - p[i + 1]) - (p[i + 6] - p[i]) * (p[i + 4] - p[i + 1])) / 2;
    return n + a;
  }, 0);
  const drape = { drapeAt: () => 2, grid: { sq: 1, ox: -512, oy: -512 } };
  const square = { ring: sq(0, 0, 20, 20), surface: 'pavers' };
  const carPark = { ring: sq(10, 0, 40, 20), surface: 'sett', lot: true };
  const both = buildPlazaMeshes([square, carPark], { drape });
  assert.equal(both.count, 2); assert.equal(both.lots, 1);
  // the square 400 m², the car park 600 m² less the 200 m² it shares with the square
  assert.ok(Math.abs(area(both) - 800) < 1, `paved ${area(both).toFixed(1)} m²`);
});

test('paved surface car parks: their aisles are left to their AI roads, the car park painted on the ground (carParks.js)', async () => {
  const { isPavedSurfaceLot, inAnyRing } = await import('../services/carParks.js');
  assert.equal(isPavedSurfaceLot(lot({})), true, 'untagged: asphalt, most car parks');
  assert.equal(isPavedSurfaceLot(lot({ parking: 'surface', surface: 'concrete' })), true);
  assert.equal(isPavedSurfaceLot(lot({ surface: 'paving_stones' })), true);
  for (const surface of ['gravel', 'unpaved', 'dirt', 'grass', 'grass_paver']) assert.equal(isPavedSurfaceLot(lot({ surface })), false, surface);
  for (const parking of ['multi-storey', 'underground', 'rooftop', 'street_side', 'lane']) assert.equal(isPavedSurfaceLot(lot({ parking })), false, parking);
  assert.equal(isPavedSurfaceLot(lot({ covered: 'yes' })), false);
  // the point test, over the grid index (rings across several cells)
  const rings = [[[0, 0], [120, 0], [120, 30], [0, 30]], [[200, 200], [210, 200], [205, 212]]];
  assert.equal(inAnyRing(110, 10, rings), true);
  assert.equal(inAnyRing(130, 10, rings), false);
  assert.equal(inAnyRing(205, 205, rings), true);
  assert.equal(inAnyRing(-5, 5, rings), false);
});

test('unpaved car parks: their ground is the surface, untagged aisles left to their AI roads, no lines on gravel or dirt', async () => {
  const { isUnpavedLot, isSurfaceLot, isPavedSurfaceLot } = await import('../services/carParks.js');
  const { areaMatIndex } = await import('../services/osmTerrainMaterials.js');
  assert.equal(isUnpavedLot(lot({ surface: 'unpaved' })), true);
  assert.equal(isUnpavedLot(lot({ surface: 'gravel' })), true);
  assert.equal(isUnpavedLot(lot({})), false);
  assert.equal(isSurfaceLot(lot({ surface: 'dirt' })), true);
  assert.equal(isPavedSurfaceLot(lot({ surface: 'dirt' })), false);
  // unpaved, untold how: gravel (the usual unpaved car park), dirt where it says dirt
  assert.equal(areaMatIndex(lot({ surface: 'unpaved' })), 6);
  assert.equal(areaMatIndex(lot({ surface: 'dirt' })), 2);
});

test('wheel stops: one across each bay of an unpaved car park, near its head; none in a paved one', async () => {
  const { buildWheelStops, WHEEL_STOP_SHAPE } = await import('../services/beamngParking.js');
  // a flat terrain 200 m across centred on the origin; a car park 40 m square round it
  const d = 200 / 111320;
  const td = (surface) => ({
    bounds: { north: d / 2, south: -d / 2, east: d / 2, west: -d / 2 }, width: 200, height: 200, heightMap: new Float32Array(200 * 200),
    osmFeatures: [{ type: 'landuse', tags: { amenity: 'parking', ...(surface ? { surface } : {}) }, geometry: ring(-d / 10, -d / 10, d / 10, d / 10) }],
  });
  // a bay at the origin, its depth (5.5 m) along +y (yaw 0): the head at y = +2.75
  const spot = { pos: [0, 0, 0], rot: [0, 0, 0, 1], scl: [2.5, 5.5, 3] };
  const stops = buildWheelStops([spot], td('unpaved'), 1);
  assert.equal(stops.length, 1);
  const st = stops[0];
  assert.equal(st.shapeName, WHEEL_STOP_SHAPE); assert.equal(st.class, 'TSStatic'); assert.equal(st.__parent, 'parking_stops');
  // its middle: 0.75 m in from the head, across the bay (the model's corner origin: box x 0..2, y -0.19..0, scaled 0.9 in x)
  const mid = [st.position[0] + 0.9 * 2 / 2, st.position[1] - 0.19 / 2];
  assert.ok(Math.abs(mid[0]) < 0.01 && Math.abs(mid[1] - (2.75 - 0.75)) < 0.01, `middle ${mid}`);
  assert.deepEqual(buildWheelStops([spot], td(null), 1), [], 'a paved car park has painted lines');
});
