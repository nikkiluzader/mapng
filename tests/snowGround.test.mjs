import test from 'node:test';
import assert from 'node:assert/strict';

import { areaMatIndex, MATERIAL_NAMES, roadGroundMat, buildOSMLayerMap, paintRoadFootprints, buildSnowGround, SNOW_MAT, SNOW_PACKED_MAT, ICE_MAT } from '../services/osmTerrainMaterials.js';
import { snowShareAt, SNOW_SHARE_MIN } from '../services/worldCover.js';
import { getLayeredRoadDecals } from '../services/beamngRoadLayers.js';
import { winterSurface, unpavedLook } from '../services/beamngRoadStyles.js';

// BeamNG 0.41 (North Cascades, levels/snowy_mountain) brought snow and ice ground models: SNOW, SNOW_PACKED, ICE.
// A 256 m map, 2 m a cell; land cover 16 x 16 cells (16 m), its north half permanent snow (class 70), the rest grass.
const lat0 = 46.86; const lng0 = 10.71; const size = 128; const S = 256;
const kx = 111320 * Math.cos((lat0 * Math.PI) / 180); const ky = 111132;
const ll = (x, y) => ({ lat: lat0 + y / ky, lng: lng0 + x / kx });
const bounds = { north: lat0 + S / 2 / ky, south: lat0 - S / 2 / ky, east: lng0 + S / 2 / kx, west: lng0 - S / 2 / kx };
const rect = (x0, y0, x1, y1) => [ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1), ll(x0, y0)];
const n = 16; const grid = new Uint8Array(n * n).fill(30);
for (let r = 0; r < n / 2; r++) for (let c = 0; c < n; c++) grid[r * n + c] = 70;   // (rows from the north)
const landCover = { grid, n };
const terrain = (osmFeatures = []) => ({ width: size, height: size, bounds, osmFeatures, landCover });
const at = (map, x, y) => MATERIAL_NAMES[map[Math.floor((y + S / 2) / 2) * size + Math.floor((x + S / 2) / 2)]];

test('the material list ends with the three winter grounds, in their places', () => {
  assert.deepEqual(MATERIAL_NAMES.slice(10), ['Snow', 'SnowPacked', 'Ice']);
  assert.equal(MATERIAL_NAMES[SNOW_MAT], 'Snow'); assert.equal(MATERIAL_NAMES[SNOW_PACKED_MAT], 'SnowPacked'); assert.equal(MATERIAL_NAMES[ICE_MAT], 'Ice');
});

test('the snow edge: whole inside, none outside, and between two cells it lies halfway', () => {
  assert.equal(snowShareAt(grid, n, 2.5, 8), 1);
  assert.equal(snowShareAt(grid, n, 13.5, 8), 0);
  assert.ok(snowShareAt(grid, n, 7.7, 8) >= SNOW_SHARE_MIN, 'just inside the edge');
  assert.ok(snowShareAt(grid, n, 8.3, 8) < SNOW_SHARE_MIN, 'just outside');
});

test('permanent snow in the land cover is painted Snow; a mapped glacier is Snow anywhere; mapped rock in the snow stays rock', () => {
  assert.equal(MATERIAL_NAMES[areaMatIndex({ tags: { natural: 'glacier' }, geometry: [] })], 'Snow');
  const map = buildOSMLayerMap(terrain([
    { type: 'landuse', tags: { natural: 'glacier' }, geometry: rect(-100, -100, -60, -60) },     // in the grass half
    { type: 'landuse', tags: { natural: 'bare_rock' }, geometry: rect(40, 40, 100, 100) },       // in the snow half
  ]), S);
  assert.equal(at(map, 0, 80), 'Snow', 'the snow half');
  assert.equal(at(map, 0, -80), 'Grass', 'the grass half');
  assert.equal(at(map, -80, -80), 'Snow', 'the glacier');
  assert.equal(at(map, 70, 70), 'ROCK', 'mapped rock keeps its ground under the land cover\'s snow');
});

test('roads of snow and ice by their tags; a paved road is packed snow over its stretch in the snow only', () => {
  assert.equal(winterSurface({ surface: 'ice' }), 'ice'); assert.equal(winterSurface({ ice_road: 'yes' }), 'ice');
  assert.equal(winterSurface({ surface: 'snow' }), 'snow'); assert.equal(winterSurface({ winter_road: 'yes' }), 'snow');
  assert.equal(winterSurface({ surface: 'asphalt' }), null);
  assert.equal(roadGroundMat({ highway: 'track', ice_road: 'yes' }, 6), ICE_MAT);
  assert.equal(roadGroundMat({ surface: 'snow' }), SNOW_PACKED_MAT);
  assert.equal(unpavedLook('snow').material, 'mapng_road_snow'); assert.equal(unpavedLook('ice').material, 'mapng_road_ice');
  // a road from the grass half north into the snow half, cut every 16 m
  const geometry = []; for (let y = -112; y <= 112; y += 16) geometry.push(ll(0, y));
  const t = terrain([{ id: 'r', type: 'road', tags: { highway: 'secondary', surface: 'asphalt' }, geometry }]);
  const map = buildOSMLayerMap(t, S); paintRoadFootprints(map, t, S);   // (the roads are painted over the ground's map, as the export does)
  assert.equal(at(map, 0, -60), 'asphalt', 'outside the snow');
  assert.equal(at(map, 0, 60), 'SnowPacked', 'inside it');
  assert.equal(at(map, 40, 60), 'Snow', 'the ground beside it');
});

test('one rule for the roads: the smallest mapped area round a place decides, then the land cover', () => {
  const snow = buildSnowGround(terrain([
    { type: 'landuse', tags: { natural: 'scree' }, geometry: rect(-120, 10, 120, 120) },         // mapped scree over the snow half
    { type: 'landuse', tags: { natural: 'glacier' }, geometry: rect(-40, 40, 40, 100) },         // a glacier inside it
  ]), S);
  assert.equal(snow(0, 70), true, 'on the glacier');
  assert.equal(snow(-100, 70), false, 'on the mapped scree, though the land cover has snow there');
  assert.equal(snow(0, -80), false, 'in the grass');
  assert.equal(buildSnowGround({ width: size, height: size, bounds, osmFeatures: [], landCover: { grid: new Uint8Array(n * n).fill(30), n } }, S), null, 'no snow on the map: nothing built');
});

test('snow is laid over a paved road only along its nodes in the snow: a cover and two banks a run', () => {
  const nodes = []; for (let x = 0; x <= 100; x += 2) nodes.push([x, 0, 0, 7]);
  const snowNodes = nodes.map((nd) => nd[0] >= 40 && nd[0] <= 80);
  const decals = getLayeredRoadDecals(nodes, 'secondary', { highway: 'secondary', lanes: '2' }, 3.5, 'r', { snowNodes, isRoadStart: true, isRoadEnd: true });
  const cover = decals.filter((d) => d.material === 'mapng_road_snow_cover'); const banks = decals.filter((d) => d.material === 'mapng_road_snow_bank');
  assert.equal(cover.length, 1); assert.equal(banks.length, 2);
  assert.equal(cover[0].nodes.length, 21, 'the 21 nodes from 40 to 80 m');
  assert.deepEqual(cover[0].startEndFade, [3, 3], 'faded where the snow begins and ends along the road');
  assert.ok(decals.some((d) => /line/.test(d.material)), 'the lines are still painted');
  assert.equal(getLayeredRoadDecals(nodes, 'secondary', { highway: 'secondary' }, 3.5, 'r', {}).filter((d) => /snow/.test(d.material)).length, 0, 'no snow nodes: none');
  // a road of snow by its tags: the snow road whole, no lines, no cover on top
  const winter = getLayeredRoadDecals(nodes, 'secondary', { highway: 'secondary', lanes: '2', winter_road: 'yes' }, 3.5, 'r', { snowNodes });
  assert.ok(winter.some((d) => d.material === 'mapng_road_snow')); assert.ok(!winter.some((d) => /line|snow_cover/.test(d.material)));
});

test('every terrain material fills all fifteen texture slots (an empty one logs "Missing Terrain texture" in the game)', async () => {
  const { REFERENCE_MATERIALS } = await import('../services/osmTerrainMaterials.js');
  const slots = ['ao', 'baseColor', 'height', 'normal', 'roughness'].flatMap((a) => ['Base', 'Detail', 'Macro'].map((b) => `${a}${b}Tex`));
  for (const name of ['Snow', 'SnowPacked', 'Ice']) {
    const m = REFERENCE_MATERIALS.find((r) => r.internalName === name);
    assert.ok(m, name);
    for (const sl of slots) assert.ok(typeof m.template[sl] === 'string' && m.template[sl].length > 1, `${name}.${sl}`);
    for (const sl of slots.filter((q) => !/Base/.test(q))) assert.match(m.template[sl], /^\/assets\/.*\.png$/, `${name}.${sl}: a real PNG under /assets`);
  }
});
