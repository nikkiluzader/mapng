// Winter Wonderland (Setup > Extras): the option's plumbing, where the ice lies, the light strings' shapes, the snow
// ground. In game: St. Augustine's old town (staug_dt), 2026-12-15.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isWinter, buildIceNearWater, ICE_NEAR_WATER_M, lightStrip, eaveSwag, treeLightStrips, parapetLightStrips,
  LIGHT_ROWS, LIGHT_SWAGS, LIGHT_PERIOD_M, getWinterLightMaterialDefs, XMAS_LIGHTS_MATERIAL, XMAS_LIGHTS_TEXTURE,
} from '../services/winterWonderland.js';
import { buildSnowGround } from '../services/osmTerrainMaterials.js';
import { getLayeredRoadDecals } from '../services/beamngRoadLayers.js';
import { getBuildingMaterialDefs, BUILDING_MATERIALS } from '../services/beamngBuildings.js';
import { getBridgeMaterialDefs, BRIDGE_ICE_MATERIAL } from '../services/beamngStructureModels.js';
import { exportSettingsFor } from '../services/exportSettings.js';
import { EXPORT_FIELDS, describeSessionConfig } from '../services/sessionConfig.js';
import { readFileSync } from 'node:fs';

const bounds = { north: 0.009, south: 0, west: 0, east: 0.009 };   // about 1 km a side at the equator
const terrain = (extra = {}) => ({ width: 1024, height: 1024, bounds, osmFeatures: [], ...extra });
const lake = { type: 'water', tags: { natural: 'water' }, geometry: [{ lat: 0.004, lng: 0.004 }, { lat: 0.004, lng: 0.005 }, { lat: 0.005, lng: 0.005 }, { lat: 0.005, lng: 0.004 }, { lat: 0.004, lng: 0.004 }] };

test('the switch: on only when the option is true', () => {
  assert.equal(isWinter({ winterWonderland: true }), true);
  for (const v of [undefined, null, {}, { winterWonderland: 'true' }, { winterWonderland: false }]) assert.equal(isWinter(v), false);
});

test('snow ground: everywhere with the extra on; the permanent snow alone when asked', () => {
  assert.equal(buildSnowGround(terrain(), 1024), null, 'off: no land cover snow, no glacier, nothing');
  const all = buildSnowGround(terrain({ winterWonderland: true }), 1024);
  assert.equal(all(0, 0), true); assert.equal(all(-400, 300), true);
  assert.equal(buildSnowGround(terrain({ winterWonderland: true }), 1024, { permanentOnly: true }), null, 'the stakes keep to the mountains');
});

test('ice near water: off without the extra, on within reach of a lake, a stream by its own width, not underground', () => {
  assert.equal(buildIceNearWater(terrain({ osmFeatures: [lake] }), 1000), null);
  assert.equal(buildIceNearWater(terrain({ winterWonderland: true }), 1000), null, 'no water mapped');
  const stats = {};
  const near = buildIceNearWater(terrain({ winterWonderland: true, osmFeatures: [lake] }), 1000, stats);
  assert.equal(stats.areas, 1);
  // the lake: x and y from about -56 to 56 m
  assert.equal(near(0, 0), true, 'on the lake');
  assert.equal(near(56 + ICE_NEAR_WATER_M - 6, 0), true, 'a road inside the reach');
  assert.equal(near(56 + ICE_NEAR_WATER_M + 12, 0), false, 'past the reach');
  assert.equal(near(-300, 300), false);
  const culvert = { type: 'water', tags: { waterway: 'stream', tunnel: 'culvert' }, geometry: [{ lat: 0.001, lng: 0 }, { lat: 0.001, lng: 0.009 }] };
  assert.equal(buildIceNearWater(terrain({ winterWonderland: true, osmFeatures: [culvert] }), 1000), null, 'a culvert ices nothing');
  const stream = { ...culvert, tags: { waterway: 'stream' } };
  const byStream = buildIceNearWater(terrain({ winterWonderland: true, osmFeatures: [stream] }), 1000);
  assert.equal(byStream(0, -389), true); assert.equal(byStream(0, -300), false);
});

test('road layers: ice over the flagged runs, under the lines; none on a road that is ice by its tags', () => {
  const nodes = Array.from({ length: 8 }, (_, i) => [i * 10, 0, 5]);
  const flags = [false, false, true, true, true, false, false, false];
  const names = (tags, opts) => getLayeredRoadDecals(nodes, 'residential', tags, 3, 'road', opts).map((d) => d.__layer);
  assert.ok(!names({}, {}).includes('ice_cover'));
  const iced = getLayeredRoadDecals(nodes, 'residential', {}, 3, 'road', { iceNodes: flags });
  const ice = iced.filter((d) => d.__layer === 'ice_cover');
  assert.equal(ice.length, 1); assert.equal(ice[0].material, 'mapng_road_ice'); assert.equal(ice[0].nodes.length, 3, 'the run of three nodes');
  assert.ok(!names({ surface: 'ice' }, { iceNodes: flags }).includes('ice_cover'));
  // (lower draws on top: over the snow cover, 7, and the asphalt; under the lines, 1 and 2)
  assert.ok(ice[0].renderPriority < 7 && ice[0].renderPriority > 2);
});

test('light strings: a strip carries the pattern on, a swag is never cut, a tree is wound, a parapet topped', () => {
  const s = lightStrip([0, 0, 5], [4, 0, 5], 0.4, LIGHT_ROWS.warm, 2);
  assert.equal(s.pos.length, 12); assert.equal(s.uv.length, 8);
  assert.equal(s.uv[0], 2 / LIGHT_PERIOD_M); assert.equal(s.uv[2], 6 / LIGHT_PERIOD_M);
  assert.equal(s.pos[8], 4.6, 'hangs 0.4 m');
  assert.equal(eaveSwag([0, 0, 5], [1, 0, 5], LIGHT_SWAGS.warm), null, 'a wall too short for a swag');
  const sw = eaveSwag([0, 0, 5], [9.5, 0, 5], LIGHT_SWAGS.colours);
  assert.equal(sw.swags, Math.round(9.5 / LIGHT_PERIOD_M)); assert.equal(sw.uv[2], sw.swags, 'whole swags');
  const tree = treeLightStrips([10, 20, 3], 12, 5, 'a');
  assert.ok(tree.length >= 20);
  for (const t of tree) { assert.ok(t.pos[2] > 3 + 12 * 0.3 && t.pos[2] < 3 + 12 * 0.95); assert.ok(Math.hypot(t.pos[0] - 10, t.pos[1] - 20) <= 5 / 2); }
  assert.deepEqual(treeLightStrips([10, 20, 3], 12, 5, 'a'), tree, 'the same tree, the same string');
  const p = parapetLightStrips([0, 0, 9], [5, 0, 9], 'deck:1');
  assert.ok(p.pos[2] > 9 && Math.abs(p.pos[11] - 9) < 0.05, 'stands on the parapet');
});

test('materials: the strings glow and are cut out by an opacity map; roofs have a snow material; a deck of ice grips as ice', () => {
  for (const def of [getWinterLightMaterialDefs()[XMAS_LIGHTS_MATERIAL], getBuildingMaterialDefs()[BUILDING_MATERIALS.xmasLights]]) {
    const st = def.Stages[0];
    assert.equal(st.baseColorMap, XMAS_LIGHTS_TEXTURE); assert.equal(st.opacityMap, XMAS_LIGHTS_TEXTURE); assert.equal(st.emissive, true); assert.equal(st.emissiveMap, XMAS_LIGHTS_TEXTURE);
    assert.equal(def.alphaTest, true); assert.equal(def.translucent, true); assert.equal(def.doubleSided, true); assert.equal(def.castShadows, false); assert.equal(def.version, 1.5);
  }
  assert.ok(getBuildingMaterialDefs()[BUILDING_MATERIALS.roofSnow].Stages[0].baseColorMap.includes('/snow/'));
  assert.equal(getBridgeMaterialDefs()[BRIDGE_ICE_MATERIAL].groundType, 'ICE');
});

test("the game still ships the lights' texture (refs/beamng, when the game is installed)", { skip: (() => { try { readFileSync(new URL('../refs/beamng/content/art_shapes.zip', import.meta.url), { flag: 'r' }).length; return false; } catch { return 'no game install here'; } })() ? 'no game install here' : false }, () => {
  const zip = readFileSync(new URL('../refs/beamng/content/art_shapes.zip', import.meta.url));
  assert.ok(zip.includes(Buffer.from('art/shapes/winter/fairylights_d.dds')), 'art/shapes/winter/fairylights_d.dds');
});

test('the option: saved, restored, listed in the summary; off by default and not counted in the settings stats', () => {
  assert.equal(exportSettingsFor({ winterWonderland: true }).mapng_beamNGWinterWonderland, 'true');
  assert.equal(exportSettingsFor({}).mapng_beamNGWinterWonderland, 'false');
  const field = EXPORT_FIELDS.find((f) => f[1] === 'mapng_beamNGWinterWonderland');
  assert.ok(field); assert.equal(field[3], false);
  assert.ok(describeSessionConfig({ advancedMode: false, export: { winterWonderland: true } }).some((r) => r.label === 'config.winterWonderland'), 'shown in Basic mode too');
  assert.ok(!describeSessionConfig({ advancedMode: true, export: { winterWonderland: false } }).some((r) => r.label === 'config.winterWonderland'));
});

test('every language names the extra', () => {
  for (const lang of ['en', 'de', 'es', 'fr', 'it', 'pl', 'ru']) {
    const d = JSON.parse(readFileSync(new URL(`../locales/${lang}.json`, import.meta.url), 'utf8'));
    for (const v of [d.setup.extras, d.exportPanel.ui.winterWonderland, d.exportPanel.ui.winterWonderlandHint, d.config.winterWonderland, d.exportSettings.winterWonderland]) assert.ok(typeof v === 'string' && v.length > 2, lang);
  }
});
