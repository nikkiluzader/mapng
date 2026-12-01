// The optional building texture pack (refs/output/buildings-plan.md, step 3): which house takes which set, the
// materials for the sets a level uses, and where their files go in the level.
//
// The pack is built by scripts/build-building-texture-pack.py (CC0 sets from ambientCG and patterns MapNG draws
// itself, cooked to DDS as the game's own textures are) and served from MapNG's storage. It is downloaded at
// Generate, never at export: the export is handed `{ quality, sets, getFile(name) }`, where `sets` is the pack's
// manifest (per set: kind, family, metresPerRepeat, meanColour, files). A level carries its own copy of the sets
// it uses; it never depends on another mod. Without a pack every building is built as before.
//
// A set is either its own colour (a brick, a slate: drawn untinted) or pale, to take the house's tint (lap siding,
// render, MapNG's shingles): TINTED below.

const PREFIX = 'pk:';
export const packKey = (id) => `${PREFIX}${id}`;
export const isPackKey = (key) => typeof key === 'string' && key.startsWith(PREFIX);
export const packIdOf = (key) => key.slice(PREFIX.length);
export const packMaterialName = (id) => `mapng_bldpk_${String(id).toLowerCase()}`;
/** Where a level keeps the pack's files, from the level's own folder. */
export const PACK_LEVEL_DIR = 'map_assets/custom_assets/osm_objects/textures';

const TINTED = new Set(['MapngClapboard', 'MapngBoardBatten', 'WoodSiding009', 'Plaster001', 'Plaster003', 'CorrugatedSteel005', 'MapngShingle3Tab', 'MapngShingleArch', 'MapngStandingSeam']);

// The sets a wall family may take: [set id or null (the game's own material, as without the pack), share].
const WALLS = {
  siding: [['MapngClapboard', 0.5], ['MapngBoardBatten', 0.12], ['WoodSiding009', 0.08], ['WoodSiding011', 0.05], ['WoodSiding013', 0.03], [null, 0.22]],
  brick: [['Bricks029', 0.16], ['Bricks037', 0.12], ['Bricks051', 0.18], ['Bricks053', 0.1], ['Bricks060', 0.08], ['Bricks097', 0.14], ['Bricks042', 0.07], [null, 0.15]],
  stucco: [['Plaster001', 0.4], ['Plaster003', 0.3], [null, 0.3]],
  stone: [['Bricks089', 0.35], ['Bricks008', 0.3], [null, 0.35]],
};
// (timber houses of the north and the Alps: dark boards in their own colour)
const WALLS_BY_REGION = {
  nordic: { siding: [['WoodSiding005', 0.3], ['MapngClapboard', 0.4], ['MapngBoardBatten', 0.15], [null, 0.15]] },
  alpine: { siding: [['WoodSiding007', 0.55], ['WoodSiding005', 0.1], ['MapngBoardBatten', 0.15], [null, 0.2]] },
};
// (RoofingTiles001, a mottled scalloped slate, is in the pack but not chosen: across a street it read as camouflage,
// in game 2026-11-30)
const SLATES = [['RoofingTiles003', 0.36], ['RoofingTiles015A', 0.22], ['RoofingTiles009', 0.14], ['RoofingTiles010', 0.1], [null, 0.18]];
const CLAYS = [['RoofingTiles011A', 0.2], ['RoofingTiles012B', 0.2], ['RoofingTiles014A', 0.16], ['RoofingTiles006', 0.1], ['RoofingTiles007', 0.1], [null, 0.24]];
const ROOFS = {
  roofShingle: [['MapngShingle3Tab', 0.45], ['MapngShingleArch', 0.4], [null, 0.15]],
  roofSlateTiles: [['RoofingTiles009', 0.3], ['RoofingTiles010', 0.2], ['RoofingTiles013A', 0.25], [null, 0.25]],
  roofRounded: CLAYS.map(([id, s]) => [id, id ? s * 0.6 : 1 - 0.76 * 0.6]),   // (the game's own clay tiles are good: kept more often)
  roofItaly: CLAYS.map(([id, s]) => [id, id ? s * 0.6 : 1 - 0.76 * 0.6]),
  roofOchre: CLAYS.map(([id, s]) => [id, id ? s * 0.6 : 1 - 0.76 * 0.6]),
  roofWood: [['WoodSiding011', 0.45], ['WoodSiding013', 0.3], [null, 0.25]],
  roofMetal: [['MapngStandingSeam', 0.6], ['CorrugatedSteel009', 0.15], [null, 0.25]],
  roofTin: [['MapngStandingSeam', 0.5], ['CorrugatedSteel009', 0.25], [null, 0.25]],
};
// What the map says a roof is made of (roof:material), as a list of sets.
const ROOF_BY_TAG = {
  thatch: [['ThatchedRoof001A', 0.6], ['ThatchedRoof002A', 0.4]], reed: [['ThatchedRoof001A', 0.5], ['ThatchedRoof002A', 0.5]],
  slate: SLATES.filter(([id]) => id), roof_tiles: CLAYS.filter(([id]) => id), tile: CLAYS.filter(([id]) => id), tiles: CLAYS.filter(([id]) => id), clay: CLAYS.filter(([id]) => id),
  metal: [['MapngStandingSeam', 0.8], ['CorrugatedSteel009', 0.2]], metal_sheet: [['MapngStandingSeam', 0.6], ['CorrugatedSteel009', 0.4]], zinc: [['MapngStandingSeam', 1]], copper: [['MapngStandingSeam', 1]],
  wood: [['WoodSiding011', 0.6], ['WoodSiding013', 0.4]], asphalt_shingle: [['MapngShingle3Tab', 0.5], ['MapngShingleArch', 0.5]], tar_paper: [['MapngShingle3Tab', 1]],
};

const pickShare = (shares, r) => {
  const total = shares.reduce((s, [, share]) => s + share, 0); let acc = 0;
  for (const [value, share] of shares) { acc += share / total; if (r < acc) return value; }
  return shares[shares.length - 1][0];
};
/** The shares with only the sets this pack holds (a newer app with an older pack) and, where asked, only the tinted ones. */
const within = (shares, sets, { tintedOnly = false } = {}) => shares.filter(([id]) => id === null || (sets[id] && (!tintedOnly || TINTED.has(id))));

/**
 * A plan (services/beamngBuildings.js planBuilding) with the pack's sets on its walls and roof, where its family has
 * some. `pack`: { sets }; `r(key)`: the building's own random number for a key; `region`: its region's name; `shade`:
 * the plan's own small shade. A mapped colour keeps a tintable set under it; a mapped roof material picks its sets.
 * Returns the plan changed, and plan.packSets (the ids it uses) for the level's copy.
 */
export function applyTexturePack(plan, tags, { pack, r, region, shade, taggedWall, taggedRoof }) {
  const sets = pack?.sets; if (!sets || plan.bare || plan.fort) return plan;
  const used = [];
  let p = plan;
  // walls: a plain wall of a family the pack has (blocks with a window sheet keep it)
  const wallShares = !plan.band && !plan.office && plan.wallFamily ? (WALLS_BY_REGION[region]?.[plan.wallFamily] || WALLS[plan.wallFamily]) : null;
  if (wallShares && !plan.partOfDam) {
    const id = pickShare(within(wallShares, sets, { tintedOnly: !!taggedWall }), r('packWall'));
    if (id) {
      // (a set in its own colour is drawn as it is; a pale one keeps the house's colour)
      p = { ...p, wall: packKey(id), wallTint: TINTED.has(id) ? plan.wallTint : shade([1, 1, 1]) };
      used.push(id);
    }
  }
  if (plan.roof !== 'flat') {
    const material = String(tags['roof:material'] || '').toLowerCase();
    // (a slate roof in terracotta tints is the game's clay roof: MapNG tints one slate texture both ways)
    const t = plan.roofTint || [1, 1, 1]; const clayTint = plan.roofMat === 'roofSlate' && t[0] > t[2] * 1.35;
    const shares = ROOF_BY_TAG[material] || (plan.roofMat === 'roofSlate' ? (clayTint ? CLAYS : SLATES) : ROOFS[plan.roofMat]);
    const fromTag = !!ROOF_BY_TAG[material];
    if (shares) {
      const id = pickShare(within(shares, sets, { tintedOnly: !!taggedRoof && !fromTag }), r('packRoof'));
      if (id) {
        p = { ...p, roofMat: packKey(id), roofTint: TINTED.has(id) || taggedRoof ? plan.roofTint : shade([1, 1, 1]) };
        used.push(id);
      }
    }
  }
  return used.length ? { ...p, packSets: used } : plan;
}

/**
 * The materials of the sets a level uses: { [material name]: definition }, their textures in the level's own folder
 * (`dir`: that folder as the game addresses it). A material names the .png; the cooked .dds lies beside it.
 */
export function packMaterialDefs(dir, ids, sets) {
  const defs = {};
  for (const id of ids) {
    const set = sets[id]; if (!set) continue;
    const file = (map) => { const f = set.files.find((x) => x.map === map); return f ? `${dir}/${f.material}` : null; };
    const stage = { baseColorMap: file('Color'), normalMap: file('NormalGL'), vertColor: true };
    const rough = file('Roughness'); if (rough) stage.roughnessMap = rough; else stage.roughnessFactor = 0.8;
    const ao = file('AmbientOcclusion'); if (ao) stage.ambientOcclusionMap = ao;
    if (set.family === 'metal') stage.metallicFactor = 0.6;
    const name = packMaterialName(id);
    defs[name] = { name, mapTo: name, class: 'Material', version: 1.5, annotation: 'BUILDINGS', Stages: [stage, {}, {}, {}], translucentBlendOp: 'None' };
  }
  return defs;
}

/** What the building step needs of a pack (plain data: it crosses to worker threads and into the step cache's key). */
export const packForBuilding = (pack) => (pack?.sets ? {
  quality: pack.quality || null, version: pack.version || null,
  sets: Object.fromEntries(Object.entries(pack.sets).map(([id, s]) => [id, { kind: s.kind, family: s.family, metresPerRepeat: s.metresPerRepeat }])),
} : null);
