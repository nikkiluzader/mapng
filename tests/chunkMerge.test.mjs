// chunkMerge.js and chunkedExport.js seamBlendFor: outputs moved into the level's frame, seams taken from neighbours.
import test from 'node:test';
import assert from 'node:assert/strict';
import { moveObject, rewritePaths, dedupeGroups } from '../services/chunkMerge.js';
import { seamBlendFor } from '../services/chunkedExport.js';

test('an object and a road move by the chunk offset and get the chunk in their name', () => {
  const o = moveObject({ class: 'TSStatic', name: 'b1', position: [1, 2, 3] }, 10, 20, 5, '1_0');
  assert.deepEqual(o.position, [11, 22, 8]); assert.equal(o.name, 'b1_c1_0');
  const r = moveObject({ class: 'DecalRoad', name: 'r', nodes: [[0, 0, 1, 6]] }, 1, 1, 1, 'k');
  assert.deepEqual(r.nodes[0], [1, 1, 2, 6]);
});
test('paths: own assets under chunks/<key>, the game models at the root, ground materials per chunk', () => {
  const t = rewritePaths('levels/a_c0/ground/x.dae levels/a_c0/map_assets/official_assets/m.dae mapng_ground_grass', 'a_c0', 'a', '0_0');
  assert.equal(t, 'levels/a/chunks/0_0/ground/x.dae levels/a/map_assets/official_assets/m.dae mapng_ground_c0_0_grass');
});
test('seam blend: weight 1 on the neighbour core edge, easing to 0', () => {
  const size = 16; const f = { x0: 0, y0: 0, size, core: [0, 0, 12, 16], heights: new Float32Array(size * size).fill(5) };
  const c = { x0: 8, y0: 0, size };
  const b = seamBlendFor(c, [f], 4);
  // chunk px 3 = global 11 (inside f's core): weight 1, target 5; global 12 (edge, d=1): 1; global 15 (d=4): 0.25
  assert.equal(b.weight[3], 1); assert.equal(b.target[3], 5); assert.equal(b.weight[4], 1); assert.equal(b.weight[7], 0.25);
  assert.equal(seamBlendFor({ x0: 100, y0: 100, size }, [f]), null);
});
test('level-wide objects keep their names (the spawn point, the forest)', () => {
  assert.equal(moveObject({ class: 'SpawnSphere', name: 'spawn_default', position: [0, 0, 0] }, 1, 1, 1, 'k').name, 'spawn_default');
  assert.equal(moveObject({ class: 'Forest', name: 'theForest' }, 1, 1, 1, 'k').name, 'theForest');
});
test('the anchor terrain files stay at the root', () => {
  assert.equal(rewritePaths('levels/a_c0/art/terrains/terrain.ter levels/a_c0/art/terrains/terrain_b.color.png', 'a_c0', 'a', '0_0'), 'levels/a/art/terrains/terrain.ter levels/a/chunks/0_0/art/terrains/terrain_b.color.png');
});
import { mergeLevelData } from '../services/chunkMerge.js';
test('level data joined: signal ids per chunk, positions moved, zones from both', () => {
  const sig = { instances: [{ id: 3, name: 'stop 3', controllerId: 1, sequenceId: 0, pos: [0, 0, 0] }], controllers: [{ id: 1 }], sequences: [] };
  let d = mergeLevelData(null, { signals: sig }, 10, 0, 0, 'a', 0);
  d = mergeLevelData(d, { signals: sig }, 20, 0, 0, 'b', 1);
  const ids = d.signals.instances.map((i) => i.id); assert.equal(new Set(ids).size, 2);
  assert.equal(d.signals.instances[1].controllerId, d.signals.controllers[1].id); assert.equal(d.signals.instances[1].sequenceId, 0);
  assert.deepEqual(d.signals.instances[1].pos, [20, 0, 0]);
  d = mergeLevelData(d, { sites: { zones: [{ name: 'A', vertices: [[0, 0, 0]] }], parkingSpots: [] } }, 5, 5, 1, 'a', 0);
  assert.deepEqual(d.sites.zones[0].vertices[0], [5, 5, 1]);
});
import { joinSeamRoads } from '../services/chunkMerge.js';
test('a road cut at a seam is joined back into one; a one-way road is not reversed', () => {
  const a = { o: { class: 'DecalRoad', material: 'm', nodes: [[0, 0, 0, 6], [10, 0, 0, 6]] }, chunk: 'a' };
  const b = { o: { class: 'DecalRoad', material: 'm', nodes: [[20, 0, 0, 6], [10, 0, 0, 6]] }, chunk: 'b' };
  const { removed, joins } = joinSeamRoads([a, b]);
  assert.equal(joins, 1); assert.ok(removed.has(b.o)); assert.deepEqual(a.o.nodes.map((n) => n[0]), [0, 10, 20]);
  const c = { o: { class: 'DecalRoad', material: 'm', oneWay: true, nodes: [[0, 0, 0, 6], [10, 0, 0, 6]] }, chunk: 'a' };
  const d = { o: { class: 'DecalRoad', material: 'm', oneWay: true, nodes: [[20, 0, 0, 6], [10, 0, 0, 6]] }, chunk: 'b' };
  assert.equal(joinSeamRoads([c, d]).joins, 0);
});
test('a road and its centre line meeting at the same seam point are each joined', () => {
  const r = (m, x0, x1, ch) => ({ o: { class: 'DecalRoad', material: m, nodes: [[x0, 0, 0, 6], [x1, 0, 0, 6]] }, chunk: ch });
  assert.equal(joinSeamRoads([r('asphalt', 0, 10, 'a'), r('line', 0, 10, 'a'), r('asphalt', 10, 20, 'b'), r('line', 10, 20, 'b')]).joins, 2);
});
test('road ends a few cm apart at a seam are joined at their midpoint', () => {
  const a = { o: { class: 'DecalRoad', material: 'm', nodes: [[0, 0, 0, 6], [10, 0, 0, 6]] }, chunk: 'a' };
  const b = { o: { class: 'DecalRoad', material: 'm', nodes: [[10, 0.16, 0, 6], [20, 0, 0, 6]] }, chunk: 'b' };
  assert.equal(joinSeamRoads([a, b]).joins, 1); assert.deepEqual(a.o.nodes[1].slice(0, 2), [10, 0.08]); assert.equal(a.o.nodes.length, 3);
});
test('a road over two seams, its pieces a few cm apart, becomes one road whatever order they come in', () => {
  const piece = (x0, x1, y, ch) => ({ o: { class: 'DecalRoad', material: 'm', nodes: [[x0, y, 0, 6], [(x0 + x1) / 2, y, 0, 6], [x1, y, 0, 6]] }, chunk: ch });
  for (const order of [[0, 1, 2], [1, 0, 2], [2, 1, 0], [1, 2, 0]]) {
    const pieces = [piece(0, 10, 0, 'a'), piece(10.1, 20, 0.05, 'b'), piece(20.1, 30, 0, 'c')];
    const list = order.map((i) => pieces[i]);
    const { joins, removed } = joinSeamRoads(list);
    assert.equal(joins, 2, `order ${order}`); assert.equal(removed.size, 2);
    const kept = list.find((r) => !removed.has(r.o));
    const xs = kept.o.nodes.map((n) => n[0]); const sorted = xs[0] < xs[xs.length - 1] ? xs : [...xs].reverse();
    assert.equal(xs.length, 7); assert.ok(sorted[0] === 0 && sorted[6] === 30, `order ${order}: ${xs}`);
    for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i] > sorted[i - 1]);
  }
  // five pieces in a row
  const five = Array.from({ length: 5 }, (_, i) => piece(i * 10, i * 10 + 9.95, 0, `c${i}`));
  assert.equal(joinSeamRoads(five).joins, 4);
});
test('a street and the viaduct over it, cut at the same seam point, are each joined to their own other half', () => {
  const at = (x0, x1, z, ch) => ({ o: { class: 'DecalRoad', material: 'm', nodes: [[x0, 0, z, 6], [x1, 0, z, 6]] }, chunk: ch });
  const streetA = at(0, 10, 0, 'a'); const streetB = at(10, 20, 0, 'b'); const deckA = at(0, 10, 8, 'a'); const deckB = at(10, 20, 8, 'b');
  const { joins } = joinSeamRoads([streetA, deckB, deckA, streetB]);
  assert.equal(joins, 2);
  for (const r of [streetA, streetB, deckA, deckB]) if (r.o.nodes.length === 3) assert.equal(new Set(r.o.nodes.map((n) => n[2])).size, 1, 'a joined road keeps one height');
  // a ramp ending 4 m above a street is never joined to it
  assert.equal(joinSeamRoads([at(0, 10, 0, 'a'), at(10, 20, 4, 'b')]).joins, 0);
});
test('a junction on a seam is left as the chunks built it', () => {
  const r = (pts, ch) => ({ o: { class: 'DecalRoad', material: 'm', nodes: pts.map(([x, y]) => [x, y, 0, 6]) }, chunk: ch });
  // one road arriving from chunk a, two branches leaving in chunk b, all at (10, 0)
  const res = joinSeamRoads([r([[0, 0], [10, 0]], 'a'), r([[10, 0], [20, 5]], 'b'), r([[10, 0.1], [20, -5]], 'b')]);
  assert.equal(res.joins, 0); assert.ok(res.ambiguous >= 1);
});
test('seam blend reads only the neighbour footprint (outside it Generate only fills)', () => {
  const size = 16; const f = { x0: 0, y0: 0, size, core: [0, 0, 12, 16], heights: new Float32Array(size * size).fill(5), runs: [[0, 0, 16]] };
  const b = seamBlendFor({ x0: 8, y0: 0, size }, [f], 4);
  assert.equal(b.weight[3], 1); assert.equal(b.weight[16 + 3], 0);   // row 1 is outside the neighbour's footprint
});

test('a folder is listed once in the merged level (the game loads it once per line naming it)', () => {
  const g = (name) => JSON.stringify({ class: 'SimGroup', name, __parent: 'MissionGroup' });
  const road = (name) => JSON.stringify({ class: 'DecalRoad', name });
  const gathered = new Map([
    ['levels/x/main/MissionGroup/items.level.json', [g('Decal_Roads'), g('tunnels'), g('Decal_Roads'), g('Decal_Roads'), g('tunnels')]],
    ['levels/x/main/MissionGroup/Decal_Roads/items.level.json', [g('Main_Street'), road('SimGroup_looking_name'), g('Main_Street'), road('dr_a_c0_0'), road('dr_a_c1_0')]],
    ['decals', ['x', 'x']],
  ]);
  assert.equal(dedupeGroups(gathered), 4);
  assert.deepEqual(gathered.get('levels/x/main/MissionGroup/items.level.json').map((l) => JSON.parse(l).name), ['Decal_Roads', 'tunnels']);
  assert.equal(gathered.get('levels/x/main/MissionGroup/Decal_Roads/items.level.json').length, 4);     // the roads all stay
  assert.equal(gathered.get('decals').length, 2);
});

import JSZip from 'jszip';
import { mergeChunks } from '../services/chunkMerge.js';

// The game's map view draws info.json's minimap tiles where their corners say. A level built in pieces kept the first
// chunk's single tile at the level's middle, its picture missing from the root: roads stood far off any picture.
test('the merged level\'s map view has one picture tile per chunk, moved with it, and the level\'s size', async () => {
  const chunk = async (key, levelName) => {
    const z = new JSZip();
    z.file(`levels/${levelName}/info.json`, JSON.stringify({ title: 'x', size: [512, 512], minimap: [{ file: 'art/terrains/terrain_b.color.png', size: [512, 512], offset: [-256, 256] }] }));
    z.file(`levels/${levelName}/art/terrains/terrain_b.color.png`, new Uint8Array([1, 2, 3]));
    return z;
  };
  const out = await mergeChunks(JSZip, [
    { zip: await chunk('0_0', 'lv_c0_0'), key: '0_0', levelName: 'lv_c0_0', offsetM: { x: -128, y: 0 }, minHeight: 0 },
    { zip: await chunk('1_0', 'lv_c1_0'), key: '1_0', levelName: 'lv_c1_0', offsetM: { x: 128, y: 0 }, minHeight: 0 },
  ], 'lv', { sizeM: [768, 512] });
  const info = JSON.parse(await out.file('levels/lv/info.json').async('string'));
  assert.deepEqual(info.size, [768, 512]);
  assert.deepEqual(info.minimap.map((t) => [t.file, t.offset]), [
    ['chunks/0_0/art/terrains/terrain_b.color.png', [-384, 256]],
    ['chunks/1_0/art/terrains/terrain_b.color.png', [-128, 256]],
  ]);
  for (const t of info.minimap) assert.ok(out.file(`levels/lv/${t.file}`), `picture ${t.file} is in the level`);
});

test('a chunked level: each chunk\'s report its own file, the level\'s report one line per chunk', async () => {
  const { chunkReportLine } = await import('../services/chunkedExport.js');
  const rep = '# MapNG BeamNG Level Export Report\n\n## Summary\n- Processing time before ZIP compression: 15.71 s\n\n## Terrain\n- Height range min/max: -10.11 m / 20.46 m\n- Terrain sample warning: none\n';
  assert.equal(chunkReportLine(rep), 'heights -10.11 m / 20.46 m, 15.71 s');
  assert.equal(chunkReportLine(rep.replace('warning: none', 'warning: 12% no data')), 'heights -10.11 m / 20.46 m, 15.71 s, warning: 12% no data');
  assert.equal(chunkReportLine('nothing'), 'report kept');
});

test('the ground-as-models anchor terrain: small, under the spawn (the map screen frames it with the roads)', async () => {
  const { groundAnchorPosition, GROUND_ANCHOR_SIZE, GROUND_ANCHOR_SQUARE_M, GROUND_ANCHOR_DEPTH_M } = await import('../services/beamngGroundModels.js');
  const side = GROUND_ANCHOR_SIZE * GROUND_ANCHOR_SQUARE_M;
  assert.ok(side < 30, `a side of ${side} m`);
  const p = groundAnchorPosition([100, -2500, 22]);
  assert.deepEqual(p.map((v) => Math.round(v * 10) / 10), [100 - side / 2, -2500 - side / 2, 22 - GROUND_ANCHOR_DEPTH_M].map((v) => Math.round(v * 10) / 10));
});

test('the texture pack\'s files are named at the level root, not under a chunk', () => {
  const t = rewritePaths('/levels/a_c0/map_assets/custom_assets/osm_objects/textures/Bricks051_b.color.png /levels/a_c0/map_assets/custom_assets/osm_objects/beamng_facade_e.png', 'a_c0', 'a', '0_0');
  assert.equal(t, '/levels/a/map_assets/custom_assets/osm_objects/textures/Bricks051_b.color.png /levels/a/chunks/0_0/map_assets/custom_assets/osm_objects/beamng_facade_e.png');
});

// ── one real terrain (plan "Phase 2") ───────────────────────────────────────
import { fitTerrainMaterials, createChunkMerger as createMergerT } from '../services/chunkMerge.js';
import JSZipT from 'jszip';

test('terrain materials are fitted to the level: spans, texture set, paths', () => {
  const mats = {
    set: { class: 'TerrainMaterialTextureSet', baseTexSize: [4608, 4608] },
    grass: { class: 'TerrainMaterial', baseColorBaseTex: '/levels/L/chunks/0_0/art/terrains/terrain.png', baseColorBaseTexSize: 2304, aoBaseTexSize: 2304, diffuseSize: 2304, aoBaseTex: '/levels/L_c0_0/art/terrains/shared_ao.png', baseColorDetailTex: '/levels/west_coast_usa/art/terrains/grass_d.png' },
  };
  const f = fitTerrainMaterials(mats, { N: 4096, texSize: 8192, worldSize: 4096, levelName: 'L' });
  assert.deepEqual(f.set.baseTexSize, [8192, 8192]);
  assert.equal(f.grass.baseColorBaseTexSize, 4096); assert.equal(f.grass.aoBaseTexSize, 4096); assert.equal(f.grass.diffuseSize, 4096);
  assert.equal(f.grass.baseColorBaseTex, '/levels/L/art/terrains/terrain.png');
  assert.equal(f.grass.aoBaseTex, '/levels/L/art/terrains/shared_ao.png');
  // (a game texture from an official level stays that level's)
  assert.equal(f.grass.baseColorDetailTex, '/levels/west_coast_usa/art/terrains/grass_d.png');
});

test('terrain mode: one terrain.ter from the cores, chunk terrain files dropped, TerrainBlock and grass made the level’s', async () => {
  const N = 16; const files = new Map(); const logs = [];
  const sink = { put: (p, d) => { files.set(p, d); }, has: (p) => files.has(p) };
  const merger = createMergerT(sink, 'L', { log: (m) => logs.push(m), terrain: { N, squareSize: 2, base: 90, maxHeight: 20, texture: { blob: new Blob(['T']), size: 32 }, sharedTextures: async (sz) => [{ path: 'shared_ao.png', blob: new Blob([String(sz)]) }] } });
  const chunk = async (key, x0, core, grass) => {
    const z = new JSZipT(); const lv = `L_c${key}`; const b = `levels/${lv}/`;
    const items = [
      { class: 'TerrainBlock', name: 'theTerrain', position: [-8, -8, 1], squareSize: 2, maxHeight: 5 },
      { class: 'GroundCover', name: 'mapng_template_cover_1', position: [0, 0, 0], persistentId: key, Types: [grass] },
      { class: 'TSStatic', name: 'house', position: [1, 2, 3] },
    ];
    z.file(`${b}main/MissionGroup/items.level.json`, items.map((o) => JSON.stringify(o)).join('\n'));
    z.file(`${b}art/terrains/main.materials.json`, JSON.stringify({ g: { class: 'TerrainMaterial', baseColorBaseTex: `/levels/${lv}/art/terrains/terrain.png`, baseColorBaseTexSize: 8 } }));
    z.file(`${b}art/terrains/terrain.ter`, 'anchor'); z.file(`${b}art/terrains/terrain.png`, 'chunktex'); z.file(`${b}terrain.terrain.json`, '{}');
    z.file(`${b}info.json`, JSON.stringify({ title: 'x', mapngSpawnScore: key === '1_0' ? 5 : 50, spawnPoints: [{ name: 'Default', objectname: 'spawn_default', preview: 'preview.png', translationId: 'Default Spawnpoint' }], minimap: [{ file: 'art/terrains/terrain.png', offset: [-8, 8], size: [16, 16] }] }));
    z.file(`${b}main/MissionGroup/PlayerDropPoints/items.level.json`, JSON.stringify({ class: 'SpawnSphere', name: 'spawn_default', position: [1, 1, 2] }));
    const size = 10; const heights = new Float32Array(size * size).fill(100); const layers = new Uint8Array(size * size);
    await merger.add({ zip: z, key, levelName: lv, offsetM: { x: x0 - 3, y: 0 }, minHeight: 95, win: { x0, y0: 0, size }, core, heights, layers, materialNames: ['A'] });
  };
  await chunk('0_0', 0, [0, 0, 8, 10], 'grass');
  await chunk('1_0', 6, [8, 0, 16, 10], 'weed');
  await merger.finish();
  assert.ok(files.has('levels/L/art/terrains/terrain.ter'));
  // (the spawn: the chunk's whose offer scores best for the level, moved with that chunk; not the first chunk's)
  assert.deepEqual((await new Response(files.get('levels/L/main/MissionGroup/PlayerDropPoints/items.level.json')).text()).split('\n').filter(Boolean).map((l) => JSON.parse(l).position), [[4, 1, 7]]);
  const ter = files.get("levels/L/art/terrains/terrain.ter");
  assert.equal(ter.length, 5 + N * N * 3 + 4 + 2);
  assert.ok(![...files.keys()].some((p) => p.includes('/chunks/') && p.includes('art/terrains/')), 'no chunk terrain files');
  assert.equal(JSON.parse(files.get('levels/L/terrain.terrain.json')).size, N);
  const items = (await new Response(files.get('levels/L/main/MissionGroup/items.level.json')).text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const tb = items.filter((o) => o.class === 'TerrainBlock'); assert.equal(tb.length, 1);
  assert.deepEqual(tb[0].position, [-16, -16, 0]); assert.equal(tb[0].maxHeight, 20); assert.equal(tb[0].baseTexSize, N);
  const gc = items.filter((o) => o.class === 'GroundCover'); assert.equal(gc.length, 2);
  assert.notEqual(gc[0].name, gc[1].name);
  const house = items.find((o) => o.name === 'house_c0_0'); assert.equal(house.position[2], 3 + 5);   // (95 - base 90)
  const mats = JSON.parse(files.get('levels/L/art/terrains/main.materials.json'));
  assert.equal(mats.g.baseColorBaseTex, '/levels/L/art/terrains/terrain.png'); assert.equal(mats.g.baseColorBaseTexSize, N);
  const info = JSON.parse(files.get('levels/L/info.json')); assert.equal(info.minimap.length, 1); assert.deepEqual(info.minimap[0].size, [32, 32]);
});
test('a level of ground models keeps the first chunk\'s spawn (its anchor terrain is under it); the user\'s points come from their chunks; shared files once', async () => {
  const nd = (list) => list.map((o) => JSON.stringify(o)).join('\n');
  const chunk = (levelName, { score, spawn, extra = [], entries = [], userDefault = false }) => {
    const z = new JSZip(); const b = `levels/${levelName}`;
    z.file(`${b}/info.json`, JSON.stringify({ title: 'x', mapngSpawnScore: score, spawnPoints: [userDefault ? { translationId: 'Home', objectname: 'spawn_default', preview: 'spawn_h.jpg' } : { name: 'Default', objectname: 'spawn_default', preview: 'preview.png', translationId: 'Default Spawnpoint' }, ...entries] }));
    z.file(`${b}/main/MissionGroup/PlayerDropPoints/items.level.json`, nd([{ class: 'SpawnSphere', name: 'spawn_default', position: spawn }, ...extra]));
    z.file(`${b}/main/MissionGroup/CameraBookmarks/items.level.json`, nd([{ class: 'CameraBookmark', name: 'map_overview', position: [0, -179.2, 190] }, { class: 'CameraBookmark', name: 'spawn_area', position: [spawn[0], spawn[1] - 25, spawn[2] + 15] }]));
    z.file(`${b}/main/MissionGroup/level_objects/items.level.json`, nd([{ class: 'TSStatic', name: 'mapng_flag_marker', position: spawn, shapeName: `/levels/${levelName}/map_assets/custom_assets/mapng_flag/flagng.dae` }, { class: 'WaterPlane', name: 'sea', position: [0, 0, 2] }]));
    z.file(`${b}/map_assets/custom_assets/mapng_flag/flagng.dae`, 'flag');
    z.file(`${b}/art/cubemaps/u/face.dds`, new Uint8Array([1])); z.file(`${b}/mapng_source/map.json`, levelName);
    if (userDefault) z.file(`${b}/spawn_h.jpg`, new Uint8Array([9]));
    return z;
  };
  const logs = [];
  const run = async (second) => mergeChunks(JSZip, [
    { zip: chunk('lv_c0_0', { score: 900, spawn: [10, 0, 1] }), key: '0_0', levelName: 'lv_c0_0', offsetM: { x: -256, y: 0 }, minHeight: 0 },
    { zip: chunk('lv_c1_0', second), key: '1_0', levelName: 'lv_c1_0', offsetM: { x: 256, y: 0 }, minHeight: 0 },
  ], 'lv', { sizeM: [1024, 512], log: (m) => logs.push(m) });
  const lines = async (out, p) => (await out.file(`levels/lv/main/MissionGroup/${p}/items.level.json`).async('string')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  let out = await run({ score: 40, spawn: [-240, 5, 1], extra: [{ class: 'SpawnSphere', name: 'spawn_mapng_a', position: [1, 1, 1] }], entries: [{ translationId: 'A', objectname: 'spawn_mapng_a', preview: 'spawn_a.jpg' }] });
  let spheres = await lines(out, 'PlayerDropPoints');
  assert.deepEqual(spheres.map((s) => [s.name, s.position]), [['spawn_default', [-246, 0, 1]], ['spawn_mapng_a', [257, 1, 1]]], 'the first chunk\'s spawn, moved with its chunk; the user\'s point from the chunk that holds it');
  const marks = await lines(out, 'CameraBookmarks');
  assert.deepEqual(marks.find((m) => m.name === 'spawn_area').position, [-246, -25, 16]);
  assert.equal(marks.filter((m) => m.name === 'spawn_area').length, 1);
  assert.equal(marks.find((m) => m.name === 'map_overview').position[1], -358.4, 'the overview bookmark over the whole level');
  const objs = await lines(out, 'level_objects');
  assert.deepEqual(objs.filter((o) => o.name === 'mapng_flag_marker').map((o) => [o.position, o.shapeName]), [[[-246, 0, 1], '/levels/lv/map_assets/custom_assets/mapng_flag/flagng.dae']]);
  assert.deepEqual(objs.find((o) => o.class === 'WaterPlane').position, [0, 0, 2], 'a level-wide object without a place is not moved with the first chunk');
  let info = JSON.parse(await out.file('levels/lv/info.json').async('string'));
  assert.deepEqual(info.spawnPoints.map((e) => e.objectname), ['spawn_default', 'spawn_mapng_a']); assert.equal('mapngSpawnScore' in info, false);
  // shared files once at the root, the bundled map data the first chunk's
  assert.ok(out.file('levels/lv/art/cubemaps/u/face.dds')); assert.ok(out.file('levels/lv/map_assets/custom_assets/mapng_flag/flagng.dae'));
  assert.equal(await out.file('levels/lv/mapng_source/map.json').async('string'), 'lv_c0_0');
  assert.deepEqual(Object.keys(out.files).filter((f) => /chunks\/.*(cubemaps|mapng_flag|mapng_source)/.test(f)), []);
  assert.ok(logs.some((l) => /spawn: the level's default is chunk 0_0's/.test(l)));
  // the user's own default point wins over any score, and its photo is kept
  out = await run({ score: 5000, spawn: [100, 0, 1], userDefault: true });
  spheres = await lines(out, 'PlayerDropPoints');
  assert.deepEqual(spheres.map((s) => s.position), [[356, 0, 1]]);
  info = JSON.parse(await out.file('levels/lv/info.json').async('string'));
  assert.equal(info.spawnPoints[0].translationId, 'Home'); assert.ok(out.file('levels/lv/spawn_h.jpg'));
});
test('a chunk reads the level\'s lidar survey in its own metres', async () => {
  const { surveyForChunk } = await import('../services/beamngLidarDecks.js');
  const { pointGrid } = await import('../services/lidarDecks.js');
  // (one surveyed point at level (1000, -500), 12 m up)
  const grid = pointGrid([{ x: [1000], y: [-500], z: [12], cls: [17] }], (x, y) => [x, y]);
  const level = { grid, datum: { scale: 1, offset: 0 }, dataset: 'd', nodes: 1, bytes: 1, points: 1, result: { pins: [1] } };
  const forChunk = surveyForChunk(level, { x: 960, y: -960 });
  const seen = []; forChunk.grid.near(40, 460, 2, (x, y, z) => seen.push([x, y, z]));
  assert.deepEqual(seen, [[40, 460, 12]], 'the point at the chunk\'s own place');
  const none = []; forChunk.grid.near(1000, -500, 2, (x, y, z) => none.push(z)); assert.deepEqual(none, []);
  assert.equal(forChunk.result, undefined, 'each chunk keeps its own pins'); assert.equal(forChunk.fromLevel, true);
  assert.deepEqual(surveyForChunk({ skipped: 'no bridges' }, { x: 1, y: 1 }), { skipped: 'no bridges' });
});
test('the road node spacing can be asked for a whole level without setting it', async () => {
  const { chooseRoadNodeSpacing } = await import('../services/beamngDecalRoads.js');
  const { exportState, ROAD_NODE_SPACING_M } = await import('../services/beamngExportState.js');
  // (700 km of road: past the budget at 2 m)
  const long = [{ type: 'road', geometry: [{ lat: 0, lng: 0 }, { lat: 0, lng: 700000 / 111320 }] }];
  exportState.roadNodeSpacingM = ROAD_NODE_SPACING_M;
  const b = chooseRoadNodeSpacing(long, { apply: false });
  assert.ok(b.spacing > ROAD_NODE_SPACING_M); assert.equal(exportState.roadNodeSpacingM, ROAD_NODE_SPACING_M);
  assert.equal(chooseRoadNodeSpacing(long).spacing, b.spacing); assert.equal(exportState.roadNodeSpacingM, b.spacing);
  exportState.roadNodeSpacingM = ROAD_NODE_SPACING_M;
});

test('terrain mode: what is built once for the level (its backdrop) goes in at the root, and the report is the level\'s', async () => {
  const N = 16; const files = new Map(); const logs = []; let asked = null;
  const sink = { put: (p, d) => { files.set(p, d); }, has: (p) => files.has(p) };
  const merger = createMergerT(sink, 'L', { log: (m) => logs.push(m), terrain: {
    N, squareSize: 2, base: 90, maxHeight: 20, texture: null,
    levelExtras: async (ctx) => {
      asked = { ref: ctx.ref, N: ctx.lt.N, sq: ctx.squareSize, level: ctx.levelName, sample: ctx.sampleObject('WaterBlock'), none: ctx.sampleObject('River') };
      return { files: [{ rel: 'map_assets/custom_assets/terrain_backdrop/terrain_backdrop.dae', data: 'DAE' }], objects: [{ group: 'level_objects', o: { class: 'TSStatic', name: 'terrain_backdrop' } }, { group: 'Water', o: { class: 'WaterBlock', name: 'lake_bd0_0' } }] };
    },
  } });
  const chunk = async (key, x0, core) => {
    const z = new JSZipT(); const lv = `L_c${key}`; const b = `levels/${lv}/`;
    z.file(`${b}main/MissionGroup/items.level.json`, JSON.stringify({ class: 'TerrainBlock', name: 'theTerrain', position: [-8, -8, 1], squareSize: 2, maxHeight: 5 }));
    z.file(`${b}main/MissionGroup/Water/items.level.json`, JSON.stringify({ class: 'WaterBlock', name: 'lake_0_0', position: [1, 1, 1], rippleTex: `/levels/${lv}/map_assets/official_assets/x/ripple.dds` }));
    z.file(`${b}info.json`, JSON.stringify({ title: 'x' }));
    z.file(`${b}mapng_source/export_report.json`, JSON.stringify({ format: 'mapng-export-report', level: lv, terrain: { width: 10 }, options: { levelName: lv, chunkCore: [0, 0, 8, 10] }, mapData: { count: 3 }, report: `chunk ${key}` }));
    const size = 10;
    await merger.add({ zip: z, key, levelName: lv, offsetM: { x: x0 - 3, y: 0 }, minHeight: 95, win: { x0, y0: 0, size }, core, heights: new Float32Array(size * size).fill(100), layers: new Uint8Array(size * size), materialNames: ['A'] });
  };
  await chunk('0_0', 0, [0, 0, 8, 10]);
  await chunk('1_0', 6, [8, 0, 16, 10]);
  await merger.finish();
  assert.deepEqual({ ref: asked.ref, N: asked.N, sq: asked.sq, level: asked.level, none: asked.none }, { ref: 90, N, sq: 2, level: 'L', none: null });
  assert.equal(asked.sample.rippleTex, '/levels/L/map_assets/official_assets/x/ripple.dds', 'a chunk\'s water object, its paths the level\'s');
  assert.equal(files.get('levels/L/map_assets/custom_assets/terrain_backdrop/terrain_backdrop.dae'), 'DAE');
  const lines = async (p) => (await new Response(files.get(p)).text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.ok((await lines('levels/L/main/MissionGroup/level_objects/items.level.json')).some((o) => o.name === 'terrain_backdrop'));
  const water = await lines('levels/L/main/MissionGroup/Water/items.level.json');
  assert.ok(water.some((o) => o.name === 'lake_bd0_0') && water.length === 3, 'the backdrop\'s water beside the chunks\' own');
  // the first chunk's report as data is held back for the level's own (services/chunkedExport.js writes it)
  assert.ok(!files.has('levels/L/mapng_source/export_report.json'));
  const j = await merger.takeReportJson();
  assert.equal(j.level, 'L_c0_0'); assert.equal(j.mapData.count, 3);
  assert.equal(await merger.takeReportJson(), null, 'taken once');
});

test('terrain mode: a failing level extra leaves the level whole', async () => {
  const files = new Map(); const logs = [];
  const merger = createMergerT({ put: (p, d) => { files.set(p, d); }, has: (p) => files.has(p) }, 'L', { log: (m) => logs.push(m), terrain: { N: 16, squareSize: 2, base: 90, maxHeight: 20, texture: null, levelExtras: async () => { throw new Error('no tiles'); } } });
  const z = new JSZipT();
  z.file('levels/L_c0_0/main/MissionGroup/items.level.json', JSON.stringify({ class: 'TerrainBlock', name: 'theTerrain', position: [-8, -8, 1], squareSize: 2, maxHeight: 5 }));
  z.file('levels/L_c0_0/info.json', JSON.stringify({ title: 'x' }));
  await merger.add({ zip: z, key: '0_0', levelName: 'L_c0_0', offsetM: { x: 0, y: 0 }, minHeight: 95, win: { x0: 0, y0: 0, size: 16 }, core: [0, 0, 16, 16], heights: new Float32Array(256).fill(100), layers: new Uint8Array(256), materialNames: ['A'] });
  await merger.finish();
  assert.ok(files.has('levels/L/art/terrains/terrain.ter'));
  assert.ok(logs.some((l) => /level extras: left out.*no tiles/.test(l)));
});

test('the level-wide facts of a chunk report: where the elevation came from, the terrain choice, the build', async () => {
  const { chunkLevelFacts } = await import('../services/chunkedExport.js');
  const rep = ['# MapNG export report', '- MapNG build: abc1234 (0.3.13)', '- Height range min/max: 1 m / 2 m', '- Turned: 90 degrees',
    '- Elevation source used: NMT EVRF2007 (Poland)', '- Terrain choice: Ready to drive', '- Base texture: osm', '- Include buildings: on',
    '- Include trees/bushes: on', '- Forest density: dense', "- Roads follow the lidar survey's slope: on", '- DecalRoad objects: 12'].join('\n');
  const facts = chunkLevelFacts(rep);
  assert.ok(facts.includes('- Elevation source used: NMT EVRF2007 (Poland)'));
  assert.ok(facts.includes('- MapNG build: abc1234 (0.3.13)'));
  assert.ok(facts.includes('- Forest density: dense'));
  assert.ok(!facts.some((l) => /Height range|DecalRoad|Include buildings/.test(l)), 'a chunk\'s own figures stay in its own report');
  assert.deepEqual(chunkLevelFacts(''), []);
});
