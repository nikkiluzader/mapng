// Simple 3D Buildings: outlines and their parts (services/buildingParts.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveBuildingParts, partTags, isBuildingPart } from '../services/buildingParts.js';

const sq = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([lng, lat]) => ({ lat: 50 + lat / 111000, lng: 10 + lng / 71000 }));
const b = (id, tags, g) => ({ id, type: 'building', tags, geometry: g });

test('a part reads as a building: its own height from where it starts, the outline\'s class where it says only yes', () => {
  const t = partTags({ 'building:part': 'yes', height: '12', min_height: '0.7', 'building:levels': '5', 'building:material': 'glass' }, { building: 'apartments' });
  assert.equal(t.building, 'apartments'); assert.equal(t.height, '11.3'); assert.equal(t['mapng:part_base'], '0.7'); assert.equal(t['building:material'], 'glass'); assert.equal(t.min_height, undefined);
  const up = partTags({ 'building:part': 'office', 'building:levels': '10', 'building:min_level': '4' }, null);
  assert.equal(up.building, 'office'); assert.equal(up['building:levels'], '6'); assert.equal(up['mapng:part_base'], '12');
  const roof = partTags({ 'building:part': 'roof', height: '13', 'building:levels': '1' }, { building: 'yes' });
  assert.equal(roof['mapng:part_base'], '12.6'); assert.ok(Math.abs(Number(roof.height) - 0.4) < 1e-9); assert.equal(roof['building:levels'], undefined);
  assert.ok(isBuildingPart({ 'building:part': 'yes' })); assert.ok(!isBuildingPart({ building: 'yes', 'building:part': 'yes' })); assert.ok(!isBuildingPart({ 'building:part': 'no' }));
});

test('an outline covered by its parts gives way to them; one hardly covered is built and its parts are not', () => {
  const outline = b(1, { building: 'apartments', name: 'A' }, sq(0, 0, 40, 20));
  const p1 = b(2, { 'building:part': 'yes', height: '12' }, sq(0, 0, 20, 20)); const p2 = b(3, { 'building:part': 'yes', height: '30', min_height: '12' }, sq(20, 0, 40, 20));
  const other = b(4, { building: 'house' }, sq(100, 0, 110, 10)); const road = { id: 9, type: 'road', tags: { highway: 'residential' }, geometry: [] };
  const sparse = b(5, { building: 'yes' }, sq(200, 0, 260, 60)); const tiny = b(6, { 'building:part': 'yes', height: '9' }, sq(205, 5, 215, 15));
  const lone = b(7, { 'building:part': 'yes', height: '6' }, sq(400, 0, 410, 10));
  const { features, stats } = resolveBuildingParts([outline, p1, p2, other, road, sparse, tiny, lone]);
  const ids = features.map((f) => f.id).sort((x, y) => x - y);
  assert.deepEqual(ids, [2, 3, 4, 5, 7, 9]);
  assert.deepEqual(stats, { parts: 4, built: 3, outlinesReplaced: 1, partsDropped: 1, orphanParts: 1, raised: 1 });
  assert.equal(features.find((f) => f.id === 2).tags.building, 'apartments'); assert.equal(features.find((f) => f.id === 3).tags.height, '18');
  assert.equal(p2.tags.min_height, '12', 'the map\'s own features are not changed');
  // no parts at all: the list comes back as it is
  const same = [outline, other]; assert.equal(resolveBuildingParts(same).features, same);
});

test('rewrite false: the same choice of what is built, the parts with their own tags', () => {
  const outline = b(1, { building: 'yes' }, sq(0, 0, 20, 20)); const p = b(2, { 'building:part': 'yes', height: '30', min_height: '12' }, sq(0, 0, 20, 20));
  const r = resolveBuildingParts([outline, p], { rewrite: false });
  assert.deepEqual(r.features.map((f) => f.id), [2]); assert.equal(r.features[0], p); assert.equal(r.stats.raised, 1);
});

test('a roof part is planned as a thin plain slab, a glass part as a curtain wall whatever its size', async () => {
  const { planBuilding } = await import('../services/beamngBuildings.js');
  const at = { area: 20, seed: 'p', rectFill: 1, lat: 54.9, lon: 23.9 };
  const roof = planBuilding(partTags({ 'building:part': 'roof', 'building:levels': '1' }, { building: 'yes' }), at);
  assert.ok(roof.eaveH < 0.6 && roof.band === null && roof.windows === false && roof.roof === 'flat', JSON.stringify([roof.eaveH, roof.band, roof.windows]));
  const bay = planBuilding(partTags({ 'building:part': 'yes', height: '12', min_height: '0.7', 'building:material': 'glass', 'building:levels': '5' }, { building: 'yes' }), at);
  assert.equal(bay.kind, 'block'); assert.equal(bay.office, true); assert.ok(Math.abs(bay.eaveH - 11.3) < 1e-9);
});

test('a building relation ties its parts to its outline whatever their shapes; an L-shaped part is matched by a point inside it', () => {
  // the outline an L; one part the L's corner (its vertex middle outside it), one a small square
  const L = [[0, 0], [40, 0], [40, 10], [10, 10], [10, 40], [0, 40]];
  const toG = (r) => r.map(([x, y]) => ({ lat: 50 + y / 111000, lng: 10 + x / 71000 }));
  const outline = b(1, { building: 'yes' }, toG(L));
  const lPart = b(2, { 'building:part': 'yes', height: '9' }, toG([[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]]));
  const small = b(3, { 'building:part': 'yes', height: '6' }, toG([[30, 0], [40, 0], [40, 10], [30, 10]]));
  const r1 = resolveBuildingParts([outline, lPart, small]);
  assert.deepEqual(r1.features.map((f) => f.id).sort(), [2, 3], 'by where they lie: both parts matched, the outline gives way');
  // by relation: a part covering little still replaces the outline
  const rel = (f, role) => ({ ...f, tags: { ...f.tags, 'mapng:building_rel': '9', 'mapng:building_role': role } });
  const r2 = resolveBuildingParts([rel(outline, 'outline'), rel(small, 'part')]);
  assert.deepEqual(r2.features.map((f) => f.id), [3]); assert.equal(r2.stats.outlinesReplaced, 1);
  assert.deepEqual(resolveBuildingParts([outline, small]).features.map((f) => f.id).sort(), [1], 'without the relation a part covering little leaves the outline');
});
