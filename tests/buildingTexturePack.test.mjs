// The optional building texture pack: which building takes which set (services/buildingTexturePack.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTexturePack, packMaterialDefs, packMaterialName, isPackKey, packIdOf, packForBuilding } from '../services/buildingTexturePack.js';

const set = (kind, family, extra = {}) => ({ kind, family, metresPerRepeat: 1.5, weight: 1, tint: false, files: [
  { name: 'x_b.color.dds', material: 'x_b.color.png', map: 'Color' }, { name: 'x_nm.normal.dds', material: 'x_nm.normal.png', map: 'NormalGL' }], ...extra });
const sets = {
  BrickA: set('wall', 'brick'), BrickB: set('wall', 'brick'), BrickOff: set('wall', 'brick', { weight: 0 }), BrickPale: set('wall', 'brick', { tint: true }),
  Lap: set('wall', 'siding', { tint: true, weight: 8 }), Boards: set('wall', 'timber'), WoodShingle: set('wall', 'shingle'),
  Slate: set('roof', 'slate'), Clay: set('roof', 'clay'), Thatch: set('roof', 'thatch'), Asphalt: set('roof', 'shingle', { tint: true }),
};
const shade = (c) => c;
const house = (over = {}) => ({ kind: 'house', wall: 'brick', wallFamily: 'brick', wallTint: [0.9, 0.9, 0.8], roof: 'gabled', roofMat: 'roofShingle', roofTint: [0.4, 0.4, 0.4], ...over });
const run = (plan, tags, r, extra = {}) => applyTexturePack(plan, tags, { pack: { sets }, r: () => r, region: 'us_east', shade, ...extra });

test('a brick house takes a brick set in its own colour, its roof a pale shingle set under its tint', () => {
  const p = run(house(), {}, 0.5);
  assert.ok(isPackKey(p.wall) && sets[packIdOf(p.wall)].family === 'brick');
  assert.notEqual(packIdOf(p.wall), 'BrickOff', 'a set of weight 0 is never chosen');
  if (!sets[packIdOf(p.wall)].tint) assert.deepEqual(p.wallTint, [1, 1, 1]);
  assert.equal(packIdOf(p.roofMat), 'Asphalt'); assert.deepEqual(p.roofTint, [0.4, 0.4, 0.4]);
  assert.deepEqual(p.packSets, [packIdOf(p.wall), 'Asphalt']);
});

test('a share keeps the game\'s own material; every set of weight above 0 can come up', () => {
  const kept = run(house(), {}, 0.01);
  assert.equal(kept.wall, 'brick');
  const seen = new Set();
  for (let i = 0; i < 400; i++) { const p = run(house(), {}, (i + 0.5) / 400); if (isPackKey(p.wall)) seen.add(packIdOf(p.wall)); }
  assert.deepEqual([...seen].sort(), ['BrickA', 'BrickB', 'BrickPale']);
});

test('a mapped wall colour takes only a pale set and keeps the colour', () => {
  for (let i = 0; i < 50; i++) {
    const p = run(house(), { 'building:colour': 'blue' }, 0.2 + i / 70, { taggedWall: [0, 0, 1] });
    assert.equal(packIdOf(p.wall), 'BrickPale'); assert.deepEqual(p.wallTint, [0.9, 0.9, 0.8]);
  }
});

test('roof:material picks its family and is never left on the game\'s material', () => {
  assert.equal(packIdOf(run(house(), { 'roof:material': 'thatch' }, 0.0).roofMat), 'Thatch');
  assert.equal(packIdOf(run(house({ roofMat: 'roofSlate' }), {}, 0.9).roofMat), 'Slate');
  assert.equal(packIdOf(run(house({ roofMat: 'roofSlate', roofTint: [0.7, 0.35, 0.25] }), {}, 0.9).roofMat), 'Clay', 'a slate roof in terracotta is a clay roof');
});

test('blocks with a window sheet, forts and flat roofs keep what they have', () => {
  const block = run(house({ kind: 'block', band: [0, 3, null], wall: null, roof: 'flat', roofMat: 'concrete' }), {}, 0.5);
  assert.equal(block.wall, null); assert.equal(block.roofMat, 'concrete'); assert.equal(block.packSets, undefined);
  const fort = house({ fort: 'castle' }); assert.equal(run(fort, {}, 0.5), fort);
});

test('without a pack the plan is returned as it is', () => {
  const p = house(); assert.equal(applyTexturePack(p, {}, { pack: null, r: () => 0.5, region: 'us_east', shade }), p);
});

test('materials name the .png beside the cooked .dds, in the level\'s own folder', () => {
  const defs = packMaterialDefs('/levels/x/tex', ['BrickA', 'Missing'], sets);
  assert.deepEqual(Object.keys(defs), [packMaterialName('BrickA')]);
  const st = defs[packMaterialName('BrickA')].Stages[0];
  assert.equal(st.baseColorMap, '/levels/x/tex/x_b.color.png'); assert.equal(st.vertColor, true); assert.equal(st.roughnessFactor, 0.8);
  assert.deepEqual(Object.keys(packForBuilding({ sets }).sets.Lap).sort(), ['family', 'kind', 'metresPerRepeat', 'tint', 'weight']);
});
