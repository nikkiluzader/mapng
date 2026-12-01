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
// render, MapNG's shingles): `tint` in the manifest.

const PREFIX = 'pk:';
export const packKey = (id) => `${PREFIX}${id}`;
export const isPackKey = (key) => typeof key === 'string' && key.startsWith(PREFIX);
export const packIdOf = (key) => key.slice(PREFIX.length);
export const packMaterialName = (id) => `mapng_bldpk_${String(id).toLowerCase()}`;
/** Where a level keeps the pack's files, from the level's own folder. */
/** The pack's window sheet (kind 'window': a grid of whole windows, `cells` in the manifest; lit copies glow at night). */
export const WINDOW_SHEET_ID = 'MapngWindows';
export const PACK_LEVEL_DIR = 'map_assets/custom_assets/osm_objects/textures';

// Which sets a building may take comes from the pack's own manifest: every set has a kind (wall, roof), a family
// (brick, stone, stucco, siding, timber, shingle, metal; slate, clay, dark, thatch), a weight among its family's and
// `tint` (pale, to take the building's colour). So the pack grows without a change here.

// A plan's wall family -> the pack families it may take: [kind, family, factor on the sets' weights].
const WALLS = {
  siding: [['wall', 'siding', 1], ['wall', 'shingle', 0.35], ['wall', 'timber', 0.12]],
  brick: [['wall', 'brick', 1]],
  stucco: [['wall', 'stucco', 1]],
  stone: [['wall', 'stone', 1]],
};
// (timber houses of the north and the Alps: dark boards in their own colour far more often)
const WALLS_BY_REGION = {
  nordic: { siding: [['wall', 'siding', 1], ['wall', 'timber', 0.9]] },
  alpine: { siding: [['wall', 'timber', 2.5], ['wall', 'siding', 1], ['wall', 'shingle', 0.4]] },
};
// The share of buildings that keep the game's own material, per plan family (variety: the game's are sets too).
const KEEP = { siding: 0.12, brick: 0.1, stucco: 0.2, stone: 0.2, roofShingle: 0.1, roofSlate: 0.12, roofSlateTiles: 0.15, roofRounded: 0.45, roofItaly: 0.45, roofOchre: 0.45, roofWood: 0.2, roofMetal: 0.2, roofTin: 0.2 };
const SLATE = [['roof', 'slate', 1]]; const CLAY = [['roof', 'clay', 1]]; const METAL = [['roof', 'metal', 1]]; const SHINGLE = [['roof', 'shingle', 1]];
const WOOD_ROOF = [['wall', 'shingle', 1]];   // (wood shingles: the same sets as on a shingled wall)
const ROOFS = {
  roofShingle: SHINGLE, roofSlateTiles: [['roof', 'slate', 1], ['roof', 'dark', 1.5]], roofRounded: CLAY, roofItaly: CLAY, roofOchre: CLAY,
  roofWood: WOOD_ROOF, roofMetal: METAL, roofTin: METAL,
};
// What the map says a roof is made of (roof:material).
const ROOF_BY_TAG = {
  thatch: [['roof', 'thatch', 1]], reed: [['roof', 'thatch', 1]], slate: SLATE, roof_tiles: CLAY, tile: CLAY, tiles: CLAY, clay: CLAY,
  metal: METAL, metal_sheet: METAL, zinc: METAL, copper: METAL, wood: WOOD_ROOF, asphalt_shingle: SHINGLE, tar_paper: SHINGLE,
};

const MASONRY_BLOCK_SHARE = 0.65; const MASONRY_BLOCK_MAX_FLOORS = 9;
const MASONRY_BLOCK_WALLS = [['brick', 4], ['stucco', 4], ['stone', 1]];
const MASONRY_BLOCK_WINDOWS = [['sash1', 2], ['sash2', 3], ['sash6', 1.5], ['casement', 2], ['transom', 2], ['apt3', 2.5], ['apt2', 2.5]];
const pickWeighted = (shares, r) => { const total = shares.reduce((n, [, w]) => n + w, 0); let at = r * total; for (const [v, w] of shares) { at -= w; if (at < 0) return v; } return shares[shares.length - 1][0]; };

// The sets of a pack by kind and family, in a fixed order (the same building takes the same set on every thread).
const indexes = new WeakMap();
function familyIndex(sets) {
  let idx = indexes.get(sets);
  if (!idx) {
    idx = new Map();
    for (const id of Object.keys(sets).sort()) {
      const s = sets[id]; const w = s.weight ?? 1; if (!(w > 0)) continue;
      const key = `${s.kind}/${s.family}`; if (!idx.has(key)) idx.set(key, []);
      idx.get(key).push([id, w, !!s.tint]);
    }
    indexes.set(sets, idx);
  }
  return idx;
}
/** One set of the families given, by weight; null with the share `keep` (the game's own material stays). */
function pickSet(sets, families, keep, r, tintedOnly) {
  if (r < keep) return null;
  const idx = familyIndex(sets); const list = [];
  for (const [kind, family, factor] of families) for (const [id, w, tint] of idx.get(`${kind}/${family}`) || []) if (!tintedOnly || tint) list.push([id, w * factor]);
  const total = list.reduce((n, [, w]) => n + w, 0); if (!(total > 0)) return null;
  let at = ((r - keep) / (1 - keep)) * total;
  for (const [id, w] of list) { at -= w; if (at < 0) return id; }
  return list[list.length - 1][0];
}

/**
 * A plan (services/beamngBuildings.js planBuilding) with the pack's sets on its walls and roof, where its family has
 * some. `pack`: { sets }; `r(key)`: the building's own random number for a key; `region`: its region's name; `shade`:
 * the plan's own small shade. A mapped colour keeps a tintable set under it; a mapped roof material picks its sets.
 * Returns the plan changed, and plan.packSets (the ids it uses) for the level's copy.
 */
export function applyTexturePack(plan, tags, { pack, r, region, shade, taggedWall, taggedRoof, brickBand = false, hasWindowSheet = false, trimColours = null }) {
  const sets = pack?.sets; if (!sets || plan.bare || plan.fort) return plan;
  const used = [];
  let p = plan;
  // A block whose walls were one of the game's window strips (every such block alike) becomes masonry with windows of
  // its own on a share of them: a brick, rendered or stone wall from the pack, and windows from MapNG's window sheet
  // in one style per building. Glass towers and tall blocks keep their strips; so does a shop floor.
  if (hasWindowSheet && plan.kind === 'block' && plan.band && !plan.office && plan.floors <= MASONRY_BLOCK_MAX_FLOORS && r('packBlock') < MASONRY_BLOCK_SHARE) {
    const fam = brickBand ? 'brick' : pickWeighted(MASONRY_BLOCK_WALLS, r('packBlockWall'));
    const id = pickSet(sets, WALLS[fam], 0, r('packBlockSet'), !!taggedWall);
    if (id) {
      const trim = trimColours?.length ? trimColours[Math.floor(r('packBlockTrim') * trimColours.length) % trimColours.length] : [[0.95, 0.95, 0.93], 1];
      p = {
        ...p, band: null, wall: packKey(id), wallFamily: fam, windows: true, masonryBlock: true,
        wallTint: sets[id].tint ? plan.wallTint : shade([1, 1, 1]),
        look: {
          bay: 2.9 + 0.9 * r('packBlockBay'), winW: 1.15, winH: 1.7, paired: r('packBlockPair') < 0.2, shutterTint: null,
          trimTint: Array.isArray(trim[0]) ? trim[0] : trim, winStyle: pickWeighted(MASONRY_BLOCK_WINDOWS, r('packBlockWin')), picture: false, smallUpper: false,
        },
      };
      used.push(id);
    }
  }
  // walls: a plain wall of a family the pack has (blocks with a window sheet keep it)
  const wallFamilies = !plan.band && !plan.office && plan.wallFamily ? (WALLS_BY_REGION[region]?.[plan.wallFamily] || WALLS[plan.wallFamily]) : null;
  if (wallFamilies) {
    const id = p.masonryBlock ? null : pickSet(sets, wallFamilies, KEEP[plan.wallFamily] ?? 0.2, r('packWall'), !!taggedWall);
    if (id) {
      // (a set in its own colour is drawn as it is; a pale one keeps the building's colour)
      p = { ...p, wall: packKey(id), wallTint: sets[id].tint ? plan.wallTint : shade([1, 1, 1]) };
      used.push(id);
    }
  }
  if (plan.roof !== 'flat') {
    const material = String(tags['roof:material'] || '').toLowerCase();
    // (a slate roof in terracotta tints is the game's clay roof: MapNG tints one slate texture both ways)
    const t = plan.roofTint || [1, 1, 1]; const clayTint = plan.roofMat === 'roofSlate' && t[0] > t[2] * 1.35;
    const fromTag = ROOF_BY_TAG[material] || null;
    const families = fromTag || (plan.roofMat === 'roofSlate' ? (clayTint ? CLAY : SLATE) : ROOFS[plan.roofMat]);
    if (families) {
      const id = pickSet(sets, families, fromTag ? 0 : (KEEP[plan.roofMat] ?? 0.2), r('packRoof'), !!taggedRoof && !fromTag);
      if (id) {
        p = { ...p, roofMat: packKey(id), roofTint: sets[id].tint || taggedRoof ? plan.roofTint : shade([1, 1, 1]) };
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
    // (lit windows: as the game's own facade sheet glows at night, services/beamngBuildings.js NIGHT_WINDOWS)
    const glow = file('Emissive'); if (glow) Object.assign(stage, { emissiveMap: glow, emissiveFactor: [1, 1, 1], instanceEmissive: true, emissiveIntensityNits: 60 });
    const name = packMaterialName(id);
    defs[name] = { name, mapTo: name, class: 'Material', version: 1.5, annotation: 'BUILDINGS', Stages: [stage, {}, {}, {}], translucentBlendOp: 'None' };
  }
  return defs;
}

/** What the building step needs of a pack (plain data: it crosses to worker threads and into the step cache's key). */
export const packForBuilding = (pack) => (pack?.sets ? {
  quality: pack.quality || null, version: pack.version || null,
  sets: Object.fromEntries(Object.entries(pack.sets).map(([id, s]) => [id, { kind: s.kind, family: s.family, metresPerRepeat: s.metresPerRepeat, tint: !!s.tint, weight: s.weight ?? 1, ...(s.cells ? { cells: s.cells } : {}) }])),
} : null);
