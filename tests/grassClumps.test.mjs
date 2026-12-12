import test from 'node:test';
import assert from 'node:assert/strict';

import {
  clumpKindsFromGroundCover, clumpPlacements, densifyKind, clumpDetailPx, clumpItemData, clumpMaterialDefs, clumpMaterialName,
  generateClumpDAE, GRASS_CLUMP_CULL_M,
} from '../services/grassClumps.js';

// Grass on models (glitter_shitter, Discord 2026-12-03: a road-mode level, always model ground, had no 3D grass):
// the level's GroundCover types become Forest clump kinds on the same layers.

const cover = (name, material, maxElements, radius, types) => ({ class: 'GroundCover', name, material, maxElements, radius, Types: [...types, {}, {}] });
const lawn = cover('mapng_lawn_cover', 'mapng_gc_grass_mown', 40000, 100, [
  { billboardUVs: [0, 0, 0.5, 0.5], layer: 'Lawn', probability: 1, sizeMin: 0.08, sizeMax: 0.16, minClumpCount: 3, maxClumpCount: 6, clumpRadius: 1, windScale: 0.05 },
]);
const field = cover('mapng_grass_cover', 'BNG_Grass_03', 80000, 100, [
  { billboardUVs: [0, 0, 0.5, 0.5], layer: 'Grass', probability: 1, sizeMin: 0.4, sizeMax: 0.7, minClumpCount: 4, maxClumpCount: 10, clumpRadius: 3, windScale: 0.08 },
  { billboardUVs: [0.5, 0, 0.5, 0.5], layer: 'Grass', probability: 0.5, sizeMin: 0.3, sizeMax: 0.5, windScale: 0.08 },
]);

test('each GroundCover type with a layer becomes a clump kind with its material, sheet rectangle, sizes and share', () => {
  const kinds = clumpKindsFromGroundCover([lawn, field]);
  assert.equal(kinds.length, 3, 'the empty type slots are left out');
  const [mown, long, short] = kinds;
  assert.equal(mown.layer, 'Lawn'); assert.equal(mown.material, 'mapng_gc_grass_mown');
  assert.deepEqual([mown.sizeMin, mown.sizeMax], [0.08, 0.16], 'lawns stay mown, a few cm tall');
  assert.equal(mown.cards, 5, 'the mean of its clump counts');
  assert.equal(long.clumpRadius, 1.5, 'a 3 m clump radius is held to a patch');
  // weights: elements per m² (maxElements over (2 radius)²) by the type's share of the cover's probabilities
  assert.ok(Math.abs(mown.weight - 1) < 1e-9);
  assert.ok(Math.abs(long.weight - 2 * (1 / 1.5)) < 1e-9 && Math.abs(short.weight - 2 * (0.5 / 1.5)) < 1e-9);
  assert.notEqual(long.name, short.name);
});

// a 10 x 10 grid at 1 m: the west half Lawn (layer 1), the east half Grass (layer 2), one road column (layer 0)
const W = 10; const H = 10;
const terrain = { width: W, height: H, minHeight: 100, heightMap: new Float32Array(W * H).fill(102) };
const layerMap = new Uint8Array(W * H).map((_, k) => { const i = k % W; return i === 4 ? 0 : i < 4 ? 1 : 2; });
const materialNames = ['asphalt', 'Lawn', 'Grass'];

test('clumps stand only on their own layer, at the ground height, within the budget', () => {
  const kinds = clumpKindsFromGroundCover([lawn, field]);
  const placed = clumpPlacements(terrain, 1, { layerMap, materialNames, kinds, budget: 2, seed: 3 });
  const total = placed.files.reduce((a, f) => a + f.count, 0);
  assert.ok(placed.squares > 0 && total > 0);
  assert.ok(total <= 2 * placed.squares * 1.5, `about the budget: ${total} on ${placed.squares} m²`);
  for (const f of placed.files) {
    for (const line of f.lines.trim().split('\n').filter(Boolean)) {
      const o = JSON.parse(line);
      const i = Math.floor(o.pos[0] + W / 2);
      assert.equal(o.type, f.kind.name);
      assert.ok(Math.abs(o.pos[2] - 2) < 1e-6, 'z: the grid height over minHeight, as the ground models');
      if (f.kind.layer === 'Lawn') assert.ok(i < 4, `a lawn clump at column ${i}`);
      else assert.ok(i > 4, `a field clump at column ${i}`);
      assert.equal(o.rotationMatrix.length, 9);
    }
  }
});

test('the instance cap holds a big level to fewer clumps, the kinds keeping their proportions', () => {
  const kinds = clumpKindsFromGroundCover([lawn, field]);
  const free = clumpPlacements(terrain, 1, { layerMap, materialNames, kinds, budget: 2, seed: 5 });
  const held = clumpPlacements(terrain, 1, { layerMap, materialNames, kinds, budget: 2, maxInstances: 20, seed: 5 });
  assert.equal(free.capped, false);
  assert.equal(held.capped, true);
  const n = (p) => p.files.reduce((a, f) => a + f.count, 0);
  assert.ok(n(held) <= 30 && n(held) < n(free), `${n(held)} held, ${n(free)} free`);
  assert.ok(held.scale < free.scale);
});

test('a clump carries the cards of the elements the budget leaves out, and is culled near the same distance whatever its size', () => {
  const [mown] = clumpKindsFromGroundCover([lawn]);
  const full = densifyKind(mown, 1);
  assert.equal(full.cards, mown.cards);
  const dense = densifyKind(mown, 0.1);
  assert.equal(dense.cards, 32, 'up to 32 cards');
  assert.ok(dense.clumpRadius > mown.clumpRadius && dense.clumpRadius <= 2);
  // (pixel size ~ width / distance: the wider patch gets a bigger cut-off so both end near GRASS_CLUMP_CULL_M)
  const px = (k) => clumpDetailPx(k); const width = (k) => 2 * k.clumpRadius + k.sizeMax;
  assert.ok(px(dense) > px(mown));
  for (const k of [mown, dense]) assert.ok(Math.abs((width(k) * 1080) / (1.27 * px(k)) - GRASS_CLUMP_CULL_M) < 15 || px(k) === 8);
});

test('the clump model, its Forest item and its material: one quad a card in a full clump, the ground cover material copied under its own name', async () => {
  const [mown] = clumpKindsFromGroundCover([lawn]);
  const dense = densifyKind(mown, 0.1);
  const dae = await generateClumpDAE(dense);
  assert.equal(dae.triangles, 2 * dense.cards, 'one quad (2 triangles) a card');
  const sparse = await generateClumpDAE({ ...mown, cards: 3 });
  assert.equal(sparse.triangles, 12, 'a small clump keeps crossed pairs');
  const text = typeof dae.data === 'string' ? dae.data : new TextDecoder().decode(dae.data instanceof Uint8Array ? dae.data : new Uint8Array(await dae.data.arrayBuffer()));
  assert.match(text, /clump_a\d+/, 'one detail level named for its pixel size');
  assert.doesNotMatch(text, /Colmesh/i, 'no collision');
  const item = clumpItemData(dense, 'lvl');
  assert.equal(item.class, 'ForestItemData');
  assert.equal(item.shapeFile, `levels/lvl/map_assets/custom_assets/grass/${dense.name}.dae`);
  const defs = clumpMaterialDefs([dense], { mapng_gc_grass_mown: { name: 'mapng_gc_grass_mown', mapTo: 'unmapped_mat', persistentId: 'x', class: 'Material', Stages: [{ baseColorMap: 'a.png' }] } });
  const m = defs[clumpMaterialName('mapng_gc_grass_mown')];
  assert.equal(m.mapTo, m.name, 'mapped to its own name, so the clump model finds it');
  assert.equal(m.persistentId, undefined);
  assert.equal(m.Stages[0].baseColorMap, 'a.png');
});

test('a level the instance cap would leave bare gets its grass along the roads first', async () => {
  const { clumpPlacements, roadDistanceGrid, GRASS_NEAR_BANDS_M } = await import('../services/grassClumps.js');
  const W = 512; const H = 512; const sq = 1;
  const terrain = { width: W, height: H, heightMap: new Float32Array(W * H), minHeight: 0 };
  const layerMap = new Uint8Array(W * H);   // (all of it the grass layer)
  const kinds = [{ name: 'k', layer: 'Grass', weight: 4 }];
  // (one road across the middle, 8 m wide)
  const roadDist = roadDistanceGrid([{ points: [[-256, 0], [256, 0]], half: 4 }], W, H, sq);
  assert.equal(roadDist.data[Math.floor(256 / roadDist.cell) * roadDist.w + 10], 0, 'on the road: 0 m');
  assert.equal(roadDist.data[5 * roadDist.w + 10], 255, 'far from it: past the widest band');
  const count = (r, test_) => r.files[0].lines.split('\n').filter(Boolean).map((l) => JSON.parse(l).pos).filter(test_).length;
  // (the cap far under the asked density: 0.5/m² asked, 0.02/m² affordable on average)
  const capped = clumpPlacements(terrain, sq, { layerMap, materialNames: ['Grass'], kinds, budget: 0.5, maxInstances: 5000, roadDist });
  assert.ok(capped.near, 'planted by the roads first');
  assert.ok(GRASS_NEAR_BANDS_M.includes(capped.near.bandM));
  const total = capped.files[0].count;
  assert.ok(Math.abs(total - 5000) < 400, `the cap holds (${total})`);
  const band = capped.near.bandM + 4 + roadDist.cell;
  const nearCount = count(capped, (p) => Math.abs(p[1]) <= band);
  assert.ok(nearCount > 0.9 * total, `nearly all of it within the band (${nearCount} of ${total})`);
  assert.ok(capped.near.perM2 > 5 * capped.perM2, 'the roadside far denser than the level average');
  // (the same level without the road grid: spread evenly, as before)
  const even = clumpPlacements(terrain, sq, { layerMap, materialNames: ['Grass'], kinds, budget: 0.5, maxInstances: 5000 });
  assert.equal(even.near, null);
  assert.ok(count(even, (p) => Math.abs(p[1]) <= band) < 0.5 * even.files[0].count);
  // (a cap that does not bite: the road grid changes nothing)
  const a = clumpPlacements(terrain, sq, { layerMap, materialNames: ['Grass'], kinds, budget: 0.5, maxInstances: 1e9, roadDist });
  const b = clumpPlacements(terrain, sq, { layerMap, materialNames: ['Grass'], kinds, budget: 0.5, maxInstances: 1e9 });
  assert.equal(a.near, null); assert.equal(a.files[0].lines, b.files[0].lines);
});
