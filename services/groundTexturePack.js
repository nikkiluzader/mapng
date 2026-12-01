// Ground surfaces from the optional texture pack (refs/output/buildings-plan.md, step 7): squares, courtyards and
// paved streets in pavings of MapNG's own choosing instead of the game's five.
//
// The pack's sets of kind 'ground' carry the paving they stand for as their family (bricks, pavers, sett, cobble,
// flagstone: services/plazas.js SETS, beamngRoadStyles.js PAVING_MATERIALS). Two ways a set is taken:
//   - a square or courtyard takes one by its own place, so the next square is laid differently;
//   - a level's paved streets take one per paving for the whole level: streets meet at junctions, where two
//     pavings of the same kind side by side would show a seam, and a town lays its streets in one stone.
// A share keeps the game's own texture (they are sets too). One export at a time: the export sets the pack at its
// start (setGroundPack) and everything of that export reads it; without a pack every surface is as before.

import { packMaterialName, PACK_LEVEL_DIR } from './buildingTexturePack.js';

const KEEP_SHARE = 0.15;
let state = null;   // { sets, byFamily: Map, seed, dir, level: Map(family -> id|null), used: Map(id -> count) }

// (a small string hash to 0..1: the same level and the same square take the same set on every run)
const hash01 = (...parts) => {
  let h = 2166136261;
  for (const ch of parts.join('|')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
};

/** Sets the pack for the export that starts now (null: none). `seed`: the level's own (its centre), `levelName`. */
export function setGroundPack(pack, { seed = '', levelName = '' } = {}) {
  if (!pack?.sets) { state = null; return; }
  const byFamily = new Map();
  for (const id of Object.keys(pack.sets).sort()) {
    const s = pack.sets[id]; if (s.kind !== 'ground' || !((s.weight ?? 1) > 0)) continue;
    if (!byFamily.has(s.family)) byFamily.set(s.family, []);
    byFamily.get(s.family).push([id, s.weight ?? 1]);
  }
  state = { sets: pack.sets, byFamily, seed: String(seed), dir: `/levels/${levelName}/${PACK_LEVEL_DIR}`, level: new Map(), used: new Map() };
}

function pick(family, r) {
  const list = state?.byFamily.get(family); if (!list?.length || r < KEEP_SHARE) return null;
  const total = list.reduce((n, [, w]) => n + w, 0); let at = ((r - KEEP_SHARE) / (1 - KEEP_SHARE)) * total;
  for (const [id, w] of list) { at -= w; if (at < 0) return id; }
  return list[list.length - 1][0];
}
const count = (id) => { if (id) state.used.set(id, (state.used.get(id) || 0) + 1); return id; };

/** The set this level's paved streets of a paving are laid in: { id, tileM } or null (the game's own). */
export function levelGroundSet(family) {
  if (!state) return null;
  if (!state.level.has(family)) state.level.set(family, count(pick(family, hash01(state.seed, 'level', family))));
  const id = state.level.get(family);
  return id ? { id, tileM: state.sets[id].metresPerRepeat || 2 } : null;
}

/** The set one square or courtyard of a paving is laid in, by its own key: { id, tileM, material } or null. */
export function squareGroundSet(family, key) {
  if (!state) return null;
  const id = count(pick(family, hash01(state.seed, 'square', family, key)));
  return id ? { id, tileM: state.sets[id].metresPerRepeat || 2, material: packMaterialName(id) } : null;
}

const fileOf = (id, map) => { const f = state.sets[id].files?.find((x) => x.map === map); return f ? `${state.dir}/${f.material}` : null; };
/** A set's texture stage (the maps it has), for a mesh's or a road decal's material. */
export function groundStage(id) {
  const stage = { baseColorMap: fileOf(id, 'Color'), normalMap: fileOf(id, 'NormalGL') };
  const rough = fileOf(id, 'Roughness'); if (rough) stage.roughnessMap = rough; else stage.roughnessFactor = 0.85;
  const ao = fileOf(id, 'AmbientOcclusion'); if (ao) stage.ambientOcclusionMap = ao;
  return stage;
}

/** The materials of the sets the squares took, for the sidewalks' materials file. */
export function groundMeshMaterialDefs() {
  const out = {};
  if (!state) return out;
  for (const id of state.used.keys()) {
    const name = packMaterialName(id);
    out[name] = { name, mapTo: name, class: 'Material', version: 1.5, annotation: 'SIDEWALK', groundType: 'COBBLESTONE', Stages: [groundStage(id), {}, {}, {}], translucentBlendOp: 'None' };
  }
  return out;
}

/** The ground sets this export took so far: { id: times }. */
export const groundUsedSets = () => (state ? Object.fromEntries(state.used) : {});
