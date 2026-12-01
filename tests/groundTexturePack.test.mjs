// Ground surfaces from the optional texture pack (services/groundTexturePack.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { setGroundPack, levelGroundSet, squareGroundSet, groundUsedSets, groundMeshMaterialDefs } from '../services/groundTexturePack.js';
import { pavingLook, PAVING_MATERIALS, pavingStrips } from '../services/beamngRoadStyles.js';

const set = (family, m) => ({ kind: 'ground', family, metresPerRepeat: m, files: [{ name: 'a_b.color.dds', material: 'a_b.color.png', map: 'Color' }, { name: 'a_nm.normal.dds', material: 'a_nm.normal.png', map: 'NormalGL' }] });
const pack = { sets: { SettA: set('sett', 2), SettB: set('sett', 2.4), BrickA: set('bricks', 2), Wall: { kind: 'wall', family: 'brick', metresPerRepeat: 1.2, files: [] } } };

test('without a pack every surface is the game\'s own', () => {
  setGroundPack(null);
  assert.equal(levelGroundSet('sett'), null); assert.equal(squareGroundSet('sett', '1,2'), null);
  assert.equal(pavingLook('sett'), PAVING_MATERIALS.sett); assert.deepEqual(groundUsedSets(), {}); assert.deepEqual(groundMeshMaterialDefs(), {});
});

test('a level\'s paved streets take one set per paving, the same on every call; the material keeps its name', () => {
  for (const seed of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
    setGroundPack(pack, { seed, levelName: 'lv' });
    const one = levelGroundSet('sett'); assert.deepEqual(levelGroundSet('sett'), one);
    const look = pavingLook('sett'); assert.equal(look.material.name, PAVING_MATERIALS.sett.material.name);
    if (one) {
      assert.ok(['SettA', 'SettB'].includes(one.id)); assert.equal(look.tileM, one.tileM); assert.equal(look.material.version, 1.5);
      assert.equal(look.material.Stages[0].baseColorMap, '/levels/lv/map_assets/custom_assets/osm_objects/textures/a_b.color.png');
      assert.equal(look.material.translucent, true, 'still a road decal');
      // the strips are as wide as the set's tile
      assert.ok(Math.abs(pavingStrips('sett', 6)[0].textureLength - 6 / Math.round(6 / one.tileM)) < 1e-9);
    } else assert.equal(look, PAVING_MATERIALS.sett);
  }
  setGroundPack(null);
});

test('squares take a set each by their own key; only ground sets of their paving; what was taken is listed', () => {
  setGroundPack(pack, { seed: 's', levelName: 'lv' });
  const seen = new Set(); let kept = 0;
  for (let i = 0; i < 200; i++) { const g = squareGroundSet('sett', `${i},0`); if (g) seen.add(g.id); else kept++; }
  assert.deepEqual([...seen].sort(), ['SettA', 'SettB']); assert.ok(kept > 5 && kept < 70, `${kept} of 200 kept the game's own`);
  assert.deepEqual(squareGroundSet('sett', '7,0'), squareGroundSet('sett', '7,0'));
  assert.equal(squareGroundSet('flagstone', '1,1'), null, 'no set of that paving');
  const used = groundUsedSets(); assert.ok(used.SettA > 0 && used.SettB > 0 && !('Wall' in used));
  const defs = groundMeshMaterialDefs(); assert.ok(defs.mapng_bldpk_setta && defs.mapng_bldpk_setta.groundType === 'COBBLESTONE');
  setGroundPack(null);
});

test('a mesh in a shape file never has a name ending in a digit (the game would read a detail level from it)', async () => {
  const { shapeMeshName } = await import('../services/beamngModelFiles.js');
  assert.equal(shapeMeshName('plazas_PavingStones037'), 'plazas_PavingStones037_m');
  assert.equal(shapeMeshName('sidewalks_a'), 'sidewalks_a'); assert.equal(shapeMeshName('plazas_pack_PavingStones037_set'), 'plazas_pack_PavingStones037_set');
  // and the squares' own names, as services/plazas.js gives them
  const src = (await import('node:fs')).readFileSync(new URL('../services/plazas.js', import.meta.url), 'utf8');
  assert.match(src, /mesh\.name = `plazas_\$\{own \? `pack_\$\{own\.id\}_set` : set\}`/);
});
