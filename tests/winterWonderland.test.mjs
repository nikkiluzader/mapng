// Winter Wonderland (Setup > Extras): the option's plumbing, where the ice lies, the light strings' shapes, the snow
// ground. In game: St. Augustine's old town (staug_dt), 2026-12-15.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isWinter, winterIcyRoads, winterSnowfall, buildIceNearWater, ICE_NEAR_WATER_M, lightStrip, eaveSwag, treeLightStrips, parapetLightStrips,
  LIGHT_ROWS, LIGHT_SWAGS, LIGHT_PERIOD_M, getWinterLightMaterialDefs, XMAS_LIGHTS_MATERIAL, XMAS_LIGHTS_TEXTURE,
  FIR_OUTLINES, waterFreezes, iceSheetQuads, buildSnowfallObject, planWinterDecor, getWinterMaterialDefs, getWinterDecorMaterialDefs,
  DECOR_SHAPES, snowOverSurfaceDefs, LAKE_ICE_MATERIAL,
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
  // (a fir of the game's: from its lowest branches, 14% up, on the model's own outline, widest low down. From a third
  // of the way up the lower branches stayed dark: the user, in game, 2026-12-15)
  const fir = treeLightStrips([0, 0, 0], 11, 5.5, 'f', 'mapng_tree_tree_douglasfir_small_b');
  const lowest = Math.min(...fir.map((t) => t.pos[2])); assert.ok(lowest < 11 * 0.2, `starts at ${lowest}`);
  const rAt = (z0, z1) => Math.max(...fir.filter((t) => t.pos[2] >= z0 && t.pos[2] < z1).map((t) => Math.hypot(t.pos[0], t.pos[1])));
  assert.ok(rAt(1.5, 3) > 1.5 && rAt(1.5, 3) <= 2.5 * 0.9 + 0.01, 'on the low branches, inside their tips'); assert.ok(rAt(8.5, 10) < 1, 'narrow at the top');
  for (const [h, bands] of Object.values(FIR_OUTLINES)) { assert.ok(h > 5 && bands.length === 10); }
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

test('road layers, the whole road snowed over: the snow road as its surface, banks only where there is no curb, a track too', () => {
  const nodes = Array.from({ length: 6 }, (_, i) => [i * 10, 0, 5]); const all = nodes.map(() => true);
  const layersOf = (highway, tags, opts) => getLayeredRoadDecals(nodes, highway, tags, 3, 'road', opts);
  const open = layersOf('residential', {}, { snowNodes: all, snowWhole: true });
  assert.ok(!open.some((d) => d.__layer === 'snow_cover'), 'no cover laid over asphalt');
  assert.ok(open.some((d) => d.material === 'mapng_road_snow')); assert.ok(!open.some((d) => /asphalt/.test(d.material)));
  assert.equal(open.filter((d) => d.material === 'mapng_road_snow_bank').length, 2);
  const curbed = layersOf('residential', {}, { snowNodes: all, snowWhole: true, curbed: true });
  assert.equal(curbed.filter((d) => d.material === 'mapng_road_snow_bank').length, 0, 'none on the sidewalk');
  assert.ok(layersOf('track', { surface: 'gravel' }, { snowNodes: all, snowWhole: true }).every((d) => !/dirt|gravel/.test(d.material)), 'a gravel track is snow');
  // (without the extra: permanent snow keeps the cover over the asphalt, as before)
  const glacier = layersOf('residential', {}, { snowNodes: all });
  assert.ok(glacier.some((d) => d.__layer === 'snow_cover')); assert.ok(glacier.some((d) => /asphalt/.test(d.material)));
  assert.ok(open.length < glacier.length, `${open.length} decals in place of ${glacier.length}`);
});

test('frozen water: still water freezes, rivers and lagoons stay open; a tile becomes quads of 32 m or less facing up', () => {
  for (const k of ['lake', 'pond', 'reservoir', 'basin', undefined]) assert.equal(waterFreezes(k), true);
  for (const k of ['river', 'lagoon']) assert.equal(waterFreezes(k), false);
  const q = iceSheetQuads([{ cx: 0, cy: 0, sx: 80, sy: 20, z: 5 }]);
  assert.equal(q.length, 3);
  for (const s of q) {
    assert.ok(Math.abs(s.pos[3] - s.pos[0]) <= 32); assert.ok(s.pos[2] > 5 && s.pos[2] < 5.1);
    const ax = s.pos[3] - s.pos[0]; const ay = s.pos[4] - s.pos[1]; const bx = s.pos[9] - s.pos[0]; const by = s.pos[10] - s.pos[1];
    assert.ok(ax * by - ay * bx > 0, 'counter-clockwise: the face looks up');
  }
  assert.equal(getWinterMaterialDefs()[LAKE_ICE_MATERIAL].groundType, 'ICE');
});

test("falling snow: the game's own snow datablock in a box that follows the camera", () => {
  const p = buildSnowfallObject();
  assert.equal(p.class, 'Precipitation'); assert.equal(p.dataBlock, 'Snow_menu'); assert.equal(p.followCam, true); assert.ok(p.dropSize >= 0.3 && p.numDrops >= 1000);
});

test('Christmas props: a tree with presents on a square and in a park, snowmen in the park, never in a building or a road', () => {
  const k = 1 / 111320; const sq = (cx, cy, w, h) => [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2], [cx - w / 2, cy - h / 2]].map(([x, y]) => ({ lat: y * k, lng: x * k }));
  const features = [
    { id: 1, tags: { place: 'square' }, geometry: sq(0, 0, 40, 40) },
    { id: 2, tags: { leisure: 'park' }, geometry: sq(200, 0, 80, 80) },
    { id: 3, type: 'building', tags: { building: 'yes' }, geometry: sq(0, 0, 10, 10) },     // in the square's middle
    { id: 4, tags: { leisure: 'park' }, geometry: sq(-200, 0, 30, 30) },                      // all road
  ];
  const { items, stats } = planWinterDecor({ features, toWorld: (lat, lng) => [lng / k, lat / k], groundAt: () => 7, half: 500, nearRoad: (x) => x < -150 });
  assert.equal(stats.trees, 2); assert.equal(stats.santa, 1); assert.ok(stats.presents >= 6); assert.equal(stats.canes, 4); assert.ok(stats.snowmen >= 2);
  assert.ok(stats.noRoom >= 1, 'the park the road fills');
  for (const it of items) {
    assert.equal(it.pos[2], 7); assert.ok(it.pos[0] > -150);
    if (it.kind === 'tree') assert.ok(!(Math.abs(it.pos[0]) < 5 && Math.abs(it.pos[1]) < 5), 'not in the building');
  }
  assert.deepEqual(planWinterDecor({ features, toWorld: (lat, lng) => [lng / k, lat / k], groundAt: () => 7, half: 500, nearRoad: (x) => x < -150 }).items, items, 'the same map, the same props');
  // every model's material is brought by the level (the game has none left), under the model's own material name
  const maps = Object.values(getWinterDecorMaterialDefs()).map((d) => d.mapTo);
  for (const m of ['christmas_tree_alpha_alt', 'christmas_tree_trunk', 'present_1', 'present_2', 'present_3', 'candycane_b', 'snowman', 'santa_claus']) assert.ok(maps.includes(m), m);
  assert.ok(!maps.includes('candycane'), "the game's own empty material is left alone");
  assert.ok(Object.values(DECOR_SHAPES).flat().every((s) => s.startsWith('/art/shapes/winter/')));
});

test('sidewalks and squares: their materials written as trodden snow, names kept, the curb left alone', () => {
  const defs = { slab: { name: 'slab', groundType: 'CONCRETE', Stages: [{ baseColorMap: 'x' }] }, curb: { name: 'curb', groundType: 'CONCRETE', Stages: [{ baseColorMap: 'c' }] } };
  const out = snowOverSurfaceDefs(defs, ['slab', 'missing']);
  assert.equal(out.snowed, 1); assert.equal(out.slab.name, 'slab'); assert.equal(out.slab.groundType, 'SNOW_PACKED'); assert.ok(out.slab.Stages[0].baseColorMap.includes('/snow/'));
  assert.equal(out.curb.Stages[0].baseColorMap, 'c'); assert.equal(defs.slab.groundType, 'CONCRETE', 'the input untouched');
});

test('its own switches: icy roads and snowfall, on unless switched off, nothing without the extra', () => {
  assert.equal(winterIcyRoads({ winterWonderland: true }), true); assert.equal(winterSnowfall({ winterWonderland: true }), true);
  assert.equal(winterIcyRoads({ winterWonderland: true, winterIcyRoads: false }), false); assert.equal(winterSnowfall({ winterWonderland: true, winterSnowfall: false }), false);
  assert.equal(winterIcyRoads({ winterIcyRoads: true }), false); assert.equal(winterSnowfall({ winterSnowfall: true }), false);
  assert.equal(buildIceNearWater(terrain({ winterWonderland: true, winterIcyRoads: false, osmFeatures: [lake] }), 1000), null, 'no ice beside the lake');
  assert.equal(exportSettingsFor({ winterWonderland: true, winterIcyRoads: false }).mapng_beamNGWinterIcyRoads, 'false');
  assert.equal(exportSettingsFor({}).mapng_beamNGWinterSnowfall, 'true');
  const rows = describeSessionConfig({ advancedMode: false, export: { winterWonderland: true, winterIcyRoads: false, winterSnowfall: true } }).map((r) => r.label);
  assert.ok(rows.includes('config.winterIcyRoads')); assert.ok(!rows.includes('config.winterSnowfall'), 'only what was switched off');
  for (const lang of ['en', 'de', 'es', 'fr', 'it', 'pl', 'ru']) {
    const d = JSON.parse(readFileSync(new URL(`../locales/${lang}.json`, import.meta.url), 'utf8'));
    for (const k of ['winterIcyRoads', 'winterSnowfall']) for (const v of [d.exportPanel.ui[k], d.exportPanel.ui[`${k}Hint`], d.config[k], d.exportSettings[k]]) assert.ok(typeof v === 'string' && v.length > 2, `${lang} ${k}`);
  }
});
