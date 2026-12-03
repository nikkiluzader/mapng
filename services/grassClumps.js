// Grass on models: the ground cover a terrain level gets, as grass clumps placed by the level's Forest.
// GroundCover grows on TerrainBlock layers only (refs/beamng-docs/GroundCover.md "Terrain dependency"), so a level
// whose ground is models (an option, and always for a shaped level: road mode, several tiles) had no 3D grass. Grass
// cards baked into tile models were measured first and dropped: every blade unique geometry for the whole map, 81 MB
// and a 23 s load for 1 km² (refs/output/backlog.md, ground as models). The Forest keeps one small model per kind
// and draws it many times, as the official levels place their grass clumps (west_coast_usa grassclump_large).
import * as THREE from 'three';
import { writeDaes } from './beamngModelFiles.js';

export const GRASS_CLUMP_DIR = 'map_assets/custom_assets/grass';
const SINK_M = 0.03;   // the ground models are within 5 cm of the grid (groundMesh.js GROUND_MAX_ERROR_M)
// (the default budget, clumps per m² of covered ground, and the most a level gets: about 1.5 M instances took ~7 s
// of Forest loading in the 2026-12-03 measurements, and each placement is ~150 bytes of text before zipping)
export const GRASS_CLUMP_BUDGET = 0.5;
export const GRASS_CLUMP_MAX_INSTANCES = 1500000;

const mulberry32 = (a) => () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// ── one clump kind per ground cover type ─────────────────────────────────────────────────────────────────────────
// The kinds come from the GroundCover
// objects a terrain level gets (beamngVegetation.js buildGroundCoverObjects), so a model level has the same grass:
// mown tufts on Lawn, long grass, weeds and flowers on Grass, dry grass on DirtGrass and Dirt, with the region's own
// sheets. One clump model per ground cover type: its material, its sheet rectangle, its size range and clump size.
// Each instance is culled by its own size on screen (one detail level, <name>_a<px>), so grass thins with distance.
export const GRASS_CLUMP_DETAIL_PX = 8;   // (a 1 m clump is about 8 px across ~105 m away on a 1080-line screen)
const CLUMP_RADIUS_MAX_M = 1.5;           // (a type's clumpRadius reaches 3 m: a clump model stays a tuft or a patch)
export const clumpMaterialName = (m) => `mapng_clump_${String(m).replace(/[^A-Za-z0-9_]/g, '_')}`;

/**
 * The clump kinds of a level's GroundCover objects: one per type that names a terrain layer. weight: that type's
 * elements per m² on its layer in the terrain level (maxElements over the cover's (2 radius)² cells, by its share of
 * the cover's probabilities).
 */
export function clumpKindsFromGroundCover(groundCoverObjects) {
  const kinds = [];
  for (const g of groundCoverObjects || []) {
    const types = (g.Types || []).filter((t) => t && t.layer && Array.isArray(t.billboardUVs) && t.probability > 0);
    const pSum = (g.Types || []).reduce((a, t) => a + (t?.probability > 0 ? t.probability : 0), 0);
    const perM2 = (Number(g.maxElements) || 0) / Math.max(1, (2 * (Number(g.radius) || 100)) ** 2);
    types.forEach((t, k) => {
      kinds.push({
        name: `mapng_grass_${String(g.name || 'cover').replace(/^mapng_/, '').replace(/_cover$/, '')}_${k}`,
        material: g.material, layer: t.layer, uv: t.billboardUVs,
        sizeMin: Number(t.sizeMin) || 0.3, sizeMax: Number(t.sizeMax) || Number(t.sizeMin) || 0.5,
        cards: Math.max(1, Math.round(((Number(t.minClumpCount) || 1) + (Number(t.maxClumpCount) || Number(t.minClumpCount) || 1)) / 2)),
        clumpRadius: Math.min(CLUMP_RADIUS_MAX_M, Number(t.clumpRadius) || 0.5),
        windScale: Number(t.windScale) || 0.08,
        weight: perM2 * (t.probability / Math.max(1e-9, pSum)),
      });
    });
  }
  return kinds;
}

// (a clump stands in for the 1/scale ground cover elements the budget leaves out: it carries their cards, spread over
// a patch as wide as theirs, so the ground reads as covered as a terrain level's with the instance count kept)
const CLUMP_CARDS_MAX = 32;
const CLUMP_PATCH_MAX_M = 2;
export function densifyKind(kind, scale) {
  if (!(scale > 0) || scale >= 1) return { ...kind, boost: 1 };
  const boost = Math.min(CLUMP_CARDS_MAX / kind.cards, 1 / scale);
  return { ...kind, boost, cards: Math.max(kind.cards, Math.round(kind.cards * boost)), clumpRadius: +Math.max(kind.clumpRadius, Math.min(CLUMP_PATCH_MAX_M, kind.clumpRadius * Math.sqrt(boost))).toFixed(2) };
}

/** A kind's clump model: its cards (one crossed pair each, as tall as the type's billboards) round its origin. */
// (the size on screen a clump stops being drawn at: its width across, so every kind ends near GRASS_CLUMP_CULL_M
// whatever its patch: an 8 px cut kept a 4 m patch drawn out to ~400 m, and the frame rate fell under a terrain level's)
export const GRASS_CLUMP_CULL_M = 100;
export const clumpDetailPx = (kind) => Math.max(GRASS_CLUMP_DETAIL_PX, Math.round(((2 * kind.clumpRadius + kind.sizeMax) * 1080) / (1.27 * GRASS_CLUMP_CULL_M)));

export async function generateClumpDAE(kind, { detailPx = clumpDetailPx(kind), seed = 11 } = {}) {
  const rnd = mulberry32(seed);
  const [u0, vt, uw, vh] = kind.uv; const v0 = 1 - vt - vh; const v1 = 1 - vt;
  const aspect = vh > 0 ? uw / vh : 1;   // (a billboard's width: its height by the sheet rectangle's shape)
  const pos = []; const uv = [];
  for (let c = 0; c < kind.cards; c++) {
    const r = c === 0 ? 0 : Math.sqrt(rnd()) * kind.clumpRadius; const a0 = rnd() * Math.PI * 2;
    const x = Math.cos(a0) * r; const y = Math.sin(a0) * r;
    const h = kind.sizeMin + rnd() * (kind.sizeMax - kind.sizeMin); const w = h * aspect; const yaw = rnd() * Math.PI;
    const sink = Math.min(SINK_M, h * 0.2);
    for (const a of (kind.cards >= 8 ? [yaw] : [yaw, yaw + Math.PI / 2])) {   // (one quad a card in a full clump: their angles vary anyway, and a crossed pair doubled the overdraw that bounds the frame)
      const dx = Math.cos(a) * w / 2; const dy = Math.sin(a) * w / 2;
      const p = [[x - dx, y - dy, -sink], [x + dx, y + dy, -sink], [x + dx, y + dy, h - sink], [x - dx, y - dy, h - sink]];
      const t = [[u0, v0], [u0 + uw, v0], [u0 + uw, v1], [u0, v1]];
      for (const k of [0, 1, 2, 0, 2, 3]) { pos.push(...p[k]); uv.push(...t[k]); }
    }
  }
  const geo = new THREE.BufferGeometry();
  const P = new Float32Array(pos); const N = new Float32Array(P.length); for (let k = 2; k < N.length; k += 3) N[k] = 1;
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ name: clumpMaterialName(kind.material) }));
  mesh.name = `clump_a${detailPx}`;
  const base00 = new THREE.Group(); base00.name = 'base00'; const start01 = new THREE.Group(); start01.name = 'start01';
  start01.add(mesh); base00.add(start01); base00.updateMatrixWorld(true);
  const [data] = await writeDaes([base00]);
  return { data, triangles: pos.length / 9 };
}

/**
 * Forest placements of the kinds on their layers, in level coordinates as the ground models (z: the grid height over
 * minHeight). budget: clump instances per m² of covered ground on average, held to maxInstances in all; the kinds
 * keep the terrain level's proportions (their weights). Returns { files: [{ kind, lines, count }], squares, scale,
 * perM2 (the budget used), capped, fullPerM2 }.
 */
export function clumpPlacements({ width: W, height: H, heightMap, minHeight }, sq, { layerMap, materialNames, kinds, budget = GRASS_CLUMP_BUDGET, maxInstances = GRASS_CLUMP_MAX_INSTANCES, keepSquare = null, seed = 13 }) {
  const ok = (v) => (Number.isFinite(v) && v > -10000 ? v : minHeight);
  const hAt = (i, j) => ok(heightMap[(H - 1 - Math.min(H - 1, Math.max(0, j))) * W + Math.min(W - 1, Math.max(0, i))]) - minHeight;
  const byLayer = new Map();   // layer index -> [kind index]
  (materialNames || []).forEach((n, li) => {
    const ks = kinds.map((k, ki) => (String(k.layer).toLowerCase() === String(n).toLowerCase() ? ki : -1)).filter((ki) => ki >= 0);
    if (ks.length) byLayer.set(li, ks);
  });
  // (first pass: how much the terrain level would plant here, to scale it to the budget)
  let squares = 0; let full = 0;
  for (let j = 0; j < H - 1; j++) for (let i = 0; i < W - 1; i++) {
    const ks = layerMap && byLayer.get(layerMap[j * W + i]); if (!ks) continue;
    if (keepSquare && !keepSquare(i, j)) continue;
    squares++; for (const ki of ks) full += kinds[ki].weight;
  }
  const area = squares * sq * sq;
  // (the budget, held to maxInstances over the whole level: a big map gets fewer, fuller clumps a square metre)
  const perM2 = area > 0 ? Math.min(budget, maxInstances / area) : 0;
  const scale = full > 0 ? Math.min(1, (perM2 * area) / (full * sq * sq)) : 0;
  const rnd = mulberry32(seed);
  const out = kinds.map(() => []);
  for (let j = 0; j < H - 1 && scale > 0; j++) for (let i = 0; i < W - 1; i++) {
    const ks = layerMap && byLayer.get(layerMap[j * W + i]); if (!ks) continue;
    if (keepSquare && !keepSquare(i, j)) continue;
    for (const ki of ks) {
      const rate = kinds[ki].weight * scale * sq * sq;
      let n = Math.floor(rate); if (rnd() < rate - n) n++;
      for (let c = 0; c < n; c++) {
        const fx = rnd(); const fy = rnd();
        const z = (hAt(i, j) * (1 - fx) + hAt(i + 1, j) * fx) * (1 - fy) + (hAt(i, j + 1) * (1 - fx) + hAt(i + 1, j + 1) * fx) * fy;
        const yaw = rnd() * Math.PI * 2; const cs = Math.cos(yaw); const sn = Math.sin(yaw);
        out[ki].push(JSON.stringify({ ctxid: 0, pos: [+((i + fx - W / 2) * sq).toFixed(3), +((j + fy - H / 2) * sq).toFixed(3), +z.toFixed(3)],
          rotationMatrix: [+cs.toFixed(6), +sn.toFixed(6), 0, +(-sn).toFixed(6), +cs.toFixed(6), 0, 0, 0, 1], scale: +(0.85 + rnd() * 0.3).toFixed(3), type: kinds[ki].name }));
      }
    }
  }
  return {
    files: kinds.map((kind, ki) => ({ kind, lines: out[ki].join('\n') + (out[ki].length ? '\n' : ''), count: out[ki].length })),
    squares, scale, perM2, capped: perM2 < budget, fullPerM2: area > 0 ? full * sq * sq / area : 0,
  };
}

/** A kind's ForestItemData (as west_coast_usa's grassclump_large), its wind from the type's windScale. */
export function clumpItemData(kind, levelName) {
  return {
    name: kind.name, internalName: kind.name, class: 'ForestItemData',
    branchAmp: 0.1, detailAmp: 0.1, detailFreq: 0.4, radius: 0.1, trunkBendScale: 0.03,
    windScale: +Math.min(0.8, Math.max(0.2, kind.windScale * 4)).toFixed(3),
    shapeFile: `levels/${levelName}/${GRASS_CLUMP_DIR}/${kind.name}.dae`,
  };
}

/** The clumps' materials: each ground cover material copied under the name its clump models use. */
export function clumpMaterialDefs(kinds, runtimeDefs) {
  const out = {};
  for (const m of new Set(kinds.map((k) => k.material))) {
    const def = runtimeDefs?.[m]; if (!def) continue;
    const { persistentId, ...rest } = structuredClone(def);
    const name = clumpMaterialName(m);
    out[name] = { ...rest, name, mapTo: name };
  }
  return out;
}
