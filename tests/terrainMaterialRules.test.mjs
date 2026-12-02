import test from 'node:test';
import assert from 'node:assert/strict';

import { areaMatIndex, MATERIAL_NAMES } from '../services/osmTerrainMaterials.js';

const mat = (tags) => MATERIAL_NAMES[areaMatIndex({ type: 'landuse', tags, geometry: [] })];

test('a railway platform area is paving, not the grass ground cover grows on (coverage level, 2026-11-24)', () => {
  assert.equal(mat({ railway: 'platform' }), 'Concrete');
  assert.equal(mat({ public_transport: 'platform' }), 'Concrete');
  assert.notEqual(mat({ railway: 'platform', surface: 'grass' }), 'Concrete', 'a tagged surface still decides');
});

import { roadGroundMat } from '../services/osmTerrainMaterials.js';
test('the ground under a road follows its surface, not only its class (coverage level, 2026-11-24)', () => {
  const name = (t, cls = 5) => MATERIAL_NAMES[roadGroundMat(t, cls)];
  assert.equal(roadGroundMat({ surface: 'grass' }), 9, 'a grass track: lawn, short mown grass only');
  assert.equal(name({ surface: 'sand' }), 'BeachSand');
  assert.equal(name({ surface: 'gravel' }), 'GRAVEL');
  assert.equal(name({ surface: 'dirt' }), 'Dirt');
  assert.equal(name({ surface: 'concrete' }), 'Concrete');
  assert.equal(name({}), 'asphalt', 'untagged: the class\'s');
  assert.equal(name({}, 6), 'GRAVEL', 'a track untagged: gravel as before');
});

test('commercial land: lawn where the satellite shows grass, concrete where built over, mapped paving kept (the user, 2026-12-02)', async () => {
  const { buildOSMLayerMap } = await import('../services/osmTerrainMaterials.js');
  const lat0 = 54.92; const lng0 = 23.95; const size = 64; const S = 128;   // 128 m, 2 m a cell
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180); const ky = 111132;
  const ll = (x, y) => ({ lat: lat0 + y / ky, lng: lng0 + x / kx });
  const bounds = { north: lat0 + S / 2 / ky, south: lat0 - S / 2 / ky, east: lng0 + S / 2 / kx, west: lng0 - S / 2 / kx };
  const rect = (x0, y0, x1, y1) => [ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1), ll(x0, y0)];
  const osmFeatures = [
    { type: 'landuse', tags: { landuse: 'commercial' }, geometry: rect(-50, -50, 50, 50) },
    { type: 'landuse', tags: { amenity: 'parking', surface: 'concrete' }, geometry: rect(-40, -10, -20, 10) },   // (paving on its green half)
  ];
  // (the satellite's classes, north-up: the west half grass (1), the east half built over (4))
  const gw = 32; const cls = new Uint8Array(gw * gw); for (let y = 0; y < gw; y++) for (let x = 0; x < gw; x++) cls[y * gw + x] = x < gw / 2 ? 1 : 4;
  const map = buildOSMLayerMap({ width: size, height: size, bounds, osmFeatures }, S, null, { groundClasses: { cls, w: gw, h: gw } });
  const at = (x, y) => map[Math.floor((y + S / 2) / 2) * size + Math.floor((x + S / 2) / 2)];
  assert.equal(at(-30, 30), 9, 'green half: lawn');
  assert.equal(at(30, 30), 7, 'built half: concrete');
  assert.notEqual(at(-30, 0), 9, 'the paving mapped on the green half stays paved');
  const bare = buildOSMLayerMap({ width: size, height: size, bounds, osmFeatures }, S, null, {});
  assert.equal(bare[Math.floor((30 + S / 2) / 2) * size + Math.floor((-30 + S / 2) / 2)], 7, 'without the satellite: concrete, as before');
});
