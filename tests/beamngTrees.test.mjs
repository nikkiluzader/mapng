import test from 'node:test';
import assert from 'node:assert/strict';

import { chooseTreeGroup, chooseTreeItem, fitMappedSize, treeHintFromTags } from '../services/beamngTrees.js';
import { TREE_GROUPS, TREE_ITEMS } from '../services/beamngTreeLibrary.js';

const pick = (opts, n = 300) => {
  const groups = {}; const types = {};
  for (let i = 0; i < n; i++) {
    const seed = `${opts.lat}:${opts.lon}:${i}`;
    const g = chooseTreeGroup({ kind: 'tree', ...opts, seed });
    const it = chooseTreeItem(g, { lat: opts.lat, lon: opts.lon, tags: opts.tags || {}, seed });
    groups[g] = (groups[g] || 0) + 1;
    types[it.type] = (types[it.type] || 0) + 1;
  }
  return { groups, types };
};
const share = (counts, key, n = 300) => (counts[key] || 0) / n;
const has = (types, re) => Object.keys(types).some((t) => re.test(t));

test('Phoenix streets: palms and broadleaves, no aspens, firs or redwoods', () => {
  const { groups, types } = pick({ lat: 33.5167, lon: -111.9774, urban: true });
  assert.ok(share(groups, 'palm') > 0.25 && share(groups, 'palm') < 0.45, `palms ${share(groups, 'palm')}`);
  assert.ok(!has(types, /douglasfir|redwood/), Object.keys(types).join(','));
  const top = Math.max(...Object.values(types));
  assert.ok(top < 40, `no single model dominates (max ${top}/300)`);
});

test('open desert: junipers; Flagstaff forest: pines', () => {
  assert.ok(share(pick({ lat: 33.6, lon: -111.7, urban: false }).groups, 'juniper') > 0.8);
  const forest = pick({ lat: 35.2, lon: -111.6, urban: false, area: true, tags: { leaf_type: 'needleleaved' } });
  assert.equal(share(forest.groups, 'pine_west'), 1);
  assert.ok(!has(forest.types, /redwood/), 'no redwoods in Arizona');
});

test('California coast: pines and oaks; redwoods only in the north; palms in LA', () => {
  const la = pick({ lat: 34.05, lon: -118.25, urban: true });
  assert.ok(share(la.groups, 'palm') > 0.45, `LA palms ${share(la.groups, 'palm')}`);
  assert.ok(la.groups.oak_west > 0);
  const sf = pick({ lat: 37.77, lon: -122.42, urban: false, tags: { leaf_type: 'needleleaved' } });
  assert.equal(share(sf.groups, 'pine_west'), 1);
  assert.ok(has(sf.types, /redwood/), 'redwoods in Northern California');
  assert.ok(!has(pick({ lat: 34.05, lon: -118.25, urban: false, tags: { leaf_type: 'needleleaved' } }).types, /redwood/));
});

test('the East: eastern broadleaves and firs, no palms', () => {
  const { groups } = pick({ lat: 42.36, lon: -71.06, urban: true });
  assert.equal(groups.palm || 0, 0);
  assert.ok(groups.deciduous > 150 && (groups.conifer || 0) > 0);
});

test('OSM tags win: genus, leaf type', () => {
  assert.equal(treeHintFromTags({ genus: 'Washingtonia' }), 'palm');
  assert.equal(chooseTreeGroup({ tags: { genus: 'Washingtonia' }, lat: 42.36, lon: -71.06, seed: 'x' }), 'palm');
  assert.equal(chooseTreeGroup({ tags: { leaf_type: 'needleleaved' }, lat: 42.36, lon: -71.06, seed: 'x' }), 'conifer');
  assert.equal(chooseTreeGroup({ tags: { leaf_type: 'broadleaved' }, lat: 42.36, lon: -71.06, seed: 'x' }), 'deciduous');
});

test('a mapped height picks the nearest model and scales to it', () => {
  const t = chooseTreeItem('palm', { tags: { height: '20' }, lat: 33.5, lon: -112, seed: 'h' });
  assert.equal(t.type, 'mapng_tree_fanpalm_slim');
  assert.ok(Math.abs(t.scale - 20 / 20.8) < 1e-9);
  assert.equal(chooseTreeItem('palm', { tags: { height: '60' }, lat: 33.5, lon: -112, seed: 'h' }).scale, 1.6, 'clamped');
  assert.equal(chooseTreeItem('palm', { tags: { height: '30 ft' }, lat: 33.5, lon: -112, seed: 'h' }).type, 'mapng_tree_palm_small');
});

test('a mapped crown diameter, with or without a height, picks and scales the model (diameter_crown=*)', () => {
  const list = TREE_GROUPS.deciduous.map(([type, height, crown]) => ({ type, height, crown }));
  // every library tree has its crown measured
  for (const members of Object.values(TREE_GROUPS)) for (const [type, h, c] of members) assert.ok(c > 0 && c < h * 4, `${type}: crown ${c} m for ${h} m`);
  // crown alone: the model whose crown is nearest, scaled to it
  const crownOnly = fitMappedSize(list, { diameter_crown: '8' });
  const [, , c] = TREE_GROUPS.deciduous.find(([t]) => t === crownOnly.type);
  assert.ok(Math.abs(crownOnly.scale * c - 8) < 1e-9);
  // both: a broad low tree takes a broad model, a slim tall one a slim model (crown over height nearest)
  const shape = (r) => { const [, h, cr] = TREE_GROUPS.deciduous.find(([t]) => t === r.type); return cr / h; };
  const broad = fitMappedSize(list, { height: '12', diameter_crown: '9' });
  const slim = fitMappedSize(list, { height: '18', diameter_crown: '5' });
  assert.ok(shape(broad) > shape(slim), `${broad.type} broader than ${slim.type}`);
  // the same tags, the same tree: a row of street trees tagged one size comes out one size
  assert.deepEqual(fitMappedSize(list, { height: '10', diameter_crown: '6' }), fitMappedSize(list, { height: '10', diameter_crown: '6' }));
  // nothing mapped: no fit; nonsense ignored; clamped where no model comes near
  assert.equal(fitMappedSize(list, {}), null);
  assert.equal(fitMappedSize(list, { diameter_crown: 'big' }), null);
  assert.equal(fitMappedSize(list, { diameter_crown: '40' }).scale, 1.6);
  assert.equal(chooseTreeItem('deciduous', { tags: { diameter_crown: '8' }, lat: 54.9, lon: 23.9, seed: 'c' }).mappedSize, true);
});

test('deterministic, and every grouped model has a template', () => {
  const a = chooseTreeItem('oak_west', { lat: 34, lon: -118, seed: 'same' });
  const b = chooseTreeItem('oak_west', { lat: 34, lon: -118, seed: 'same' });
  assert.deepEqual(a, b);
  for (const members of Object.values(TREE_GROUPS)) {
    for (const [name, h] of members) {
      assert.ok(TREE_ITEMS[name]?.shapeFile?.endsWith('.dae'), name);
      assert.ok(h > 0);
    }
  }
});

test('library item names never collide with material names (scots_pine was rejected in-game)', async () => {
  const { readFileSync } = await import('node:fs');
  const shapeLib = JSON.parse(readFileSync(new URL('../public/beamng_shape_materials.json', import.meta.url), 'utf8'));
  const { getBiomeRuntimeMaterialDefs } = await import('../services/beamngRuntimeMaterialCatalog.js');
  const { BEAMNG_BIOMES } = await import('../services/beamngBiomeCatalog.js');
  const materials = new Set();
  for (const set of Object.values(shapeLib)) for (const [k, v] of Object.entries(set)) { materials.add(k.toLowerCase()); if (v?.mapTo) materials.add(String(v.mapTo).toLowerCase()); }
  for (const b of BEAMNG_BIOMES) for (const k of Object.keys(getBiomeRuntimeMaterialDefs(b))) materials.add(k.toLowerCase());
  for (const name of Object.keys(TREE_ITEMS)) assert.ok(!materials.has(name.toLowerCase()), `${name} is also a material name`);
});

test('tree shapes link their shipped imposters beside the mirrored copy', async () => {
  const { createBeamNGLinkFileRegistry } = await import('../services/beamngLinkFiles.js');
  const { SHAPE_IMPOSTER_FILES } = await import('../services/beamngTreeLibrary.js');
  const reg = createBeamNGLinkFileRegistry('mylevel', { companions: SHAPE_IMPOSTER_FILES });
  const mirrored = reg.rewriteAssetPath(TREE_ITEMS.mapng_tree_fanpalm_tall.shapeFile);
  const links = Object.fromEntries(reg.getLinkFiles().map((f) => [f.path, JSON.parse(f.contents).path]));
  const base = mirrored.slice(1);
  assert.equal(links[`${base}.link`], '/levels/west_coast_usa/art/shapes/trees/trees_palm/fanpalm_tall.dae');
  assert.equal(links[`${base}.imposter.dds.link`], '/levels/west_coast_usa/art/shapes/trees/trees_palm/fanpalm_tall.dae.imposter.dds');
  assert.ok(links[`${base}.imposter_normals.dds.link`] && links[`${base}.asset.json.link`]);
});

test('bushes and woods floors follow the climate', async () => {
  const { chooseTreeGroup: group, understoryGroup } = await import('../services/beamngTrees.js');
  const shrub = (lat, lon) => group({ kind: 'shrub', lat, lon, seed: 's' });
  assert.equal(shrub(33.45, -112.07), 'desert_shrub', 'Phoenix');
  assert.equal(shrub(34.05, -118.25), 'shrub_west', 'Los Angeles chaparral');
  assert.equal(shrub(43.3, 5.4), 'shrub_west', 'Marseille maquis');
  assert.equal(shrub(1.35, 103.8), 'tropical_understory', 'Singapore');
  assert.equal(shrub(51.5, -0.1), 'shrub', 'London');
  assert.equal(understoryGroup(42.4, -71.1), 'fern', 'Massachusetts woods');
  assert.equal(understoryGroup(1.35, 103.8), 'tropical_understory');
  assert.equal(understoryGroup(33.45, -112.07), null, 'no ferns in the desert');
  assert.equal(understoryGroup(37.8, -122.3), null, 'summer-dry California: grass floors');
});

test('the desert side of California keeps desert bushes', async () => {
  const { chooseTreeGroup: group } = await import('../services/beamngTrees.js');
  assert.equal(group({ kind: 'shrub', lat: 33.83, lon: -116.55, seed: 's' }), 'desert_shrub', 'Palm Springs');
  assert.equal(group({ kind: 'shrub', lat: 39.53, lon: -119.81, seed: 's' }), 'desert_shrub', 'Reno');
  assert.equal(group({ kind: 'shrub', lat: 36.17, lon: -115.14, seed: 's' }), 'desert_shrub', 'Las Vegas');
});

test('mountain trees: untagged trees high up are conifers; tags still win; the tropics have no such line', async () => {
  const { chooseTreeGroup, montaneConiferLine } = await import('../services/beamngTrees.js');
  // Tignes (French Alps), 45.5°N: the region alone draws broadleaves and holm oaks
  const at = (elevation, extra = {}) => chooseTreeGroup({ kind: 'tree', lat: 45.5, lon: 6.94, seed: 's1', elevation, ...extra });
  assert.equal(at(2100), 'conifer');
  assert.equal(at(1800), 'conifer');
  assert.ok(Math.abs(montaneConiferLine(45.5) - 1380) < 30);
  // a broadleaf tagged as such stays one
  assert.equal(at(2100, { tags: { leaf_type: 'broadleaved' } }), 'deciduous');
  // low down the old rule decides (no elevation known: as before)
  assert.equal(chooseTreeGroup({ kind: 'tree', lat: 45.5, lon: 6.94, seed: 's1' }), chooseTreeGroup({ kind: 'tree', lat: 45.5, lon: 6.94, seed: 's1', elevation: 300 }));
  assert.equal(montaneConiferLine(5), null);
  // the Colorado Rockies, 39.6°N at 2,900 m: western pines
  assert.equal(chooseTreeGroup({ kind: 'tree', lat: 39.6, lon: -105.9, seed: 's2', elevation: 2900 }), 'pine_west');
});

test('every library model carries its measured low reach and trunk reach, the trunk reach never the larger', async () => {
  const { treeItemLowReach, treeItemTrunkReach } = await import('../services/beamngTrees.js');
  for (const members of Object.values(TREE_GROUPS)) for (const [type] of members) {
    const low = treeItemLowReach(type); const trunk = treeItemTrunkReach(type);
    assert.ok(low != null && trunk != null, `${type} has both reaches`);
    assert.ok(trunk <= low + 1e-9, `${type}: below 2 m is part of below 4.5 m`);
  }
  // (a biome's own item names the same shape: the library's measures)
  assert.equal(treeItemLowReach('tro_tree_1_huge'), treeItemLowReach('mapng_tree_tro_tree_1_huge'));
  // (the jungle filler whose roots lay across the reported road reaches far past the old 2 m margin)
  assert.ok(treeItemLowReach('mapng_tree_tro_tree_1_filler') > 8);
});

test('a mapped tree by a road: the model of its kind that keeps its trunk within the room, nearest in height', async () => {
  const { slimmerTreeItem, treeItemTrunkReach, treeItemHeight } = await import('../services/beamngTrees.js');
  const pick = slimmerTreeItem('mapng_tree_tro_tree_1_filler', 1, 2.5);
  assert.ok(pick && pick.fits, 'a model of the kind fits 2.5 m');
  assert.ok(pick.reach <= 2.5 && Math.abs(pick.reach - treeItemTrunkReach(pick.type) * pick.scale) < 1e-9);
  assert.ok(pick.scale >= 0.5 && pick.scale <= 1.6);
  // (no room at all: the slimmest of the kind, reaching less than the tree's own, marked as not fitting)
  const tight = slimmerTreeItem('mapng_tree_tro_tree_1_filler', 1, 0);
  assert.ok(tight && !tight.fits && tight.reach < treeItemTrunkReach('mapng_tree_tro_tree_1_filler'));
  assert.equal(slimmerTreeItem('no_such_model', 1, 5), null);
  assert.ok(treeItemHeight(pick.type) > 0);
});
