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

test('surface car parks are built as slabs: asphalt untagged, concrete and stone as mapped, unpaved ones left as ground', async () => {
  const { isSlabLot, slabLotSurface } = await import('../services/plazas.js');
  assert.equal(isSlabLot(lot({})), true, 'untagged: asphalt, most car parks');
  assert.equal(isSlabLot(lot({ parking: 'surface' })), true);
  assert.equal(slabLotSurface({}), 'asphalt');
  assert.equal(slabLotSurface({ surface: 'concrete' }), 'concrete');
  assert.equal(slabLotSurface({ surface: 'paving_stones' }), 'pavers');
  assert.equal(slabLotSurface({ surface: 'sett' }), 'sett');
  for (const surface of ['gravel', 'unpaved', 'dirt', 'grass', 'grass_paver']) assert.equal(isSlabLot(lot({ surface })), false, surface);
  for (const parking of ['multi-storey', 'underground', 'rooftop', 'street_side', 'lane']) assert.equal(isSlabLot(lot({ parking })), false, parking);
  assert.equal(isSlabLot(lot({ covered: 'yes' })), false);
});

test('stall lines in a slab car park are painted on the slab, not as decals; aisles inside it are left invisible', async () => {
  const { buildPlazaMeshes } = await import('../services/plazas.js');
  const drape = { drapeAt: () => 2, grid: { sq: 1, ox: -512, oy: -512 } };
  const res = buildPlazaMeshes([{ ring: [[0, 0], [30, 0], [30, 20], [0, 20]], surface: 'asphalt', lot: true }], {
    drape, paint: [{ a: [5, 2], b: [5, 7.5], w: 0.12 }, { a: [7.5, 2], b: [7.5, 7.5], w: 0.12 }],
  });
  assert.equal(res.lots, 1); assert.equal(res.paintStrips, 2);
  const paint = res.meshes.find((m) => m.name === 'plazas_paint');
  assert.ok(paint, 'a paint mesh');
  const z = paint.geometry.getAttribute('position').array;
  for (let i = 2; i < z.length; i += 3) assert.ok(Math.abs(z[i] - (2 + 0.04 + 0.012)) < 1e-6, 'just over the slab');
  // every strip faces up
  const n = paint.geometry.getAttribute('normal').array;
  for (let i = 2; i < n.length; i += 3) assert.ok(n[i] > 0.99);
});
