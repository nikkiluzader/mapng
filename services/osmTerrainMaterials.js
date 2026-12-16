/**
 * OSM-driven terrain material painting for BeamNG levels.
 *
 * Reads OSM feature data and rasterizes it onto a BeamNG terrain layer map
 * (a Uint8Array where each byte is a material index, terrain-space origin at
 * the SW corner, Y increases northward, row-major: index = y*size + x).
 *
 * Material definitions reference textures from BeamNG's base game levels —
 * no textures are generated; only the material JSON is needed in the ZIP.
 */

import { isWinter } from './winterWonderland.js';
import {
  getTerrainLevelFallbacks,
  getTerrainSemanticCandidates,
} from './beamngBiomeCatalog.js';
import { TERRAIN_MATERIAL_LIBRARY } from './beamngTerrainMaterialLibrary.js';
import { buildUrbanRoadClassifier, estimateRoadCrossSection, isOneWayRoad } from './roadWidth.js';
import { placeRoadFeatures } from './placedRoads.js';
import { frameUV, isTurned } from './mapFrame.js';
import { getEffectiveRoadLayer } from './roadNetwork.js';
import { CURB_ONLY_M, sidewalkSides } from './beamngSidewalks.js';
import { osmRockAllowed, steepRockFrom, snowShareAt, hasLandCoverSnow, SNOW_SHARE_MIN } from './worldCover.js';
import { winterSurface } from './beamngRoadStyles.js';
import { railHalfWidth, railKindOf, undergroundRailIds } from './railways.js';
import { fastHypot } from './fastMath.js';
import { stepWidth } from './stepFlights.js';

// ── Material names ─────────────────────────────────────────────────────────
// Index 0 = DefaultMaterial (satellite base), 1–9 = BeamNG-referenced materials
// (9 Lawn: mown grass of parks, greens and cemeteries, under short cover only).
// 10 Snow: permanent snow and ice (the game's SNOW ground model, 0.41), where the land cover or a mapped glacier has it.
// 11 SnowPacked, 12 Ice: under a road of packed snow or ice (ground models SNOW_PACKED, ICE): the tyres' grip there.
const MATERIAL_NAMES_LIST = ['DefaultMaterial', 'Grass', 'Dirt', 'BeachSand', 'ROCK', 'asphalt', 'GRAVEL', 'Concrete', 'DirtGrass', 'Lawn', 'Snow', 'SnowPacked', 'Ice'];
export const SNOW_MAT = 10;
export const SNOW_PACKED_MAT = 11;
export const ICE_MAT = 12;
const SNOW_MAX_GRADIENT2 = 1.42;   // (tan 50 degrees, squared: steeper ground holds no snow, it is rock)

// Ordered name list for the .ter material slot array and external consumers.
export const MATERIAL_NAMES = MATERIAL_NAMES_LIST;

// ── Game-referenced material definitions ───────────────────────────────────
// These are copied from real BeamNG terrain material definitions. During export
// we keep the detail/macro slots intact and only rewrite the base slots so they
// point at the generated terrain base in the exported level.
export const REFERENCE_MATERIALS = [
  {
    internalName: 'Grass',
    template: {
      class: 'TerrainMaterial',
      annotation: 'GRASS',
      aoBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_ao.png',
      aoBaseTexSize: 2048,
      aoDetailTex: '/assets/materials/terrain/grass/t_grass_01/t_grass_01_ao.png',
      aoMacroTex: '/assets/materials/terrain/grass/macro_grass/t_macro_grass_ao.png',
      aoMacroTexSize: 100,
      baseColorBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_b.png',
      baseColorBaseTexSize: 2048,
      baseColorDetailStrength: [0.319999993, 0],
      baseColorDetailTex: '/assets/materials/terrain/grass/t_grass_01/t_grass_01_b.png',
      baseColorMacroStrength: [0.100000001, 0.400000006],
      baseColorMacroTex: '/assets/materials/terrain/grass/macro_grass/t_macro_grass_b.png',
      baseColorMacroTexSize: 100,
      detailDistAtten: [0, 0.899999976],
      detailDistances: [0, 0, 30, 60],
      groundmodelName: 'GRASS',
      heightBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_h.png',
      heightBaseTexSize: 2048,
      heightDetailTex: '/assets/materials/terrain/grass/t_grass_01/t_grass_01_h.png',
      heightMacroTex: '/assets/materials/terrain/grass/macro_grass/t_macro_grass_h.png',
      heightMacroTexSize: 100,
      macroDistAtten: [0.349999994, 0],
      macroDistances: [0, 0, 400, 8000],
      normalBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_nm.png',
      normalBaseTexSize: 2048,
      normalDetailStrength: [0.600000024, 0],
      normalDetailTex: '/assets/materials/terrain/grass/t_grass_01/t_grass_01_nm.png',
      normalMacroStrength: [0.400000006, 0.600000024],
      normalMacroTex: '/assets/materials/terrain/grass/macro_grass/t_macro_grass_nm.png',
      normalMacroTexSize: 100,
      roughnessBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_r.png',
      roughnessBaseTexSize: 2048,
      roughnessDetailStrength: [0.899999976, 0],
      roughnessDetailTex: '/assets/materials/terrain/grass/t_grass_01/t_grass_01_r.png',
      roughnessMacroStrength: [0.200000003, 0.5],
      roughnessMacroTex: '/assets/materials/terrain/grass/macro_grass/t_macro_grass_r.png',
      roughnessMacroTexSize: 100,
    },
  },
  {
    internalName: 'Dirt',
    template: {
      class: 'TerrainMaterial',
      aoBaseTex: '/levels/gridmap_v2/art/terrains/t_terrain_base_ao.png',
      aoBaseTexSize: 2048,
      aoDetailTex: '/assets/materials/terrain/soil/dirt_loose_dusty/t_dirt_loose_dusty_ao.png',
      aoMacroTex: '/assets/materials/terrain/rock/macro_rocky/t_macro_rocky_ao.png',
      baseColorBaseTex: '/levels/gridmap_v2/art/terrains/t_terrain_base_b.png',
      baseColorBaseTexSize: 2048,
      baseColorDetailStrength: [0.25, 0.25],
      baseColorDetailTex: '/assets/materials/terrain/soil/dirt_loose_dusty/t_dirt_loose_dusty_b.png',
      baseColorMacroStrength: [0.100000001, 0.200000003],
      baseColorMacroTex: '/assets/materials/terrain/rock/macro_rocky/t_macro_rocky_b.png',
      detailDistance: 25,
      detailSize: 2,
      detailStrength: 0.5,
      diffuseSize: 50,
      groundmodelName: 'DIRT',
      heightBaseTex: '/levels/gridmap_v2/art/terrains/t_terrain_base_h.png',
      heightBaseTexSize: 2048,
      heightDetailTex: '/assets/materials/terrain/soil/dirt_loose_dusty/t_dirt_loose_dusty_h.png',
      heightMacroTex: '/assets/materials/terrain/rock/macro_rocky/t_macro_rocky_h.png',
      macroDistance: 1000,
      macroDistances: [0, 10, 100, 3000],
      macroSize: 40,
      macroStrength: 0.5,
      normalBaseTex: '/levels/gridmap_v2/art/terrains/t_terrain_base_nm.png',
      normalBaseTexSize: 2048,
      normalDetailStrength: [0.699999988, 0.150000006],
      normalDetailTex: '/assets/materials/terrain/soil/dirt_loose_dusty/t_dirt_loose_dusty_nm.png',
      normalMacroStrength: [0.300000012, 0.400000006],
      normalMacroTex: '/assets/materials/terrain/rock/macro_rocky/t_macro_rocky_nm.png',
      roughnessBaseTex: '/levels/gridmap_v2/art/terrains/t_terrain_base_r.png',
      roughnessBaseTexSize: 2048,
      roughnessDetailStrength: [0.300000012, 0.300000012],
      roughnessDetailTex: '/assets/materials/terrain/soil/dirt_loose_dusty/t_dirt_loose_dusty_r.png',
      roughnessMacroStrength: [0.200000003, 0.699999988],
      roughnessMacroTex: '/assets/materials/terrain/rock/macro_rocky/t_macro_rocky_r.png',
    },
  },
  {
    // Dry, patchy grass-over-soil — used for OSM scrub/heath/shrubbery so they
    // stop reading as manicured lawn. Mirrors east_coast_usa's 'dirt_grass'
    // (detail/macro textures are core /assets paths; base slots are rewritten
    // at export like every other slot).
    internalName: 'DirtGrass',
    template: {
      class: 'TerrainMaterial',
      annotation: 'GRASS',
      aoBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_ao.png',
      aoBaseTexSize: 2048,
      aoDetailTex: '/assets/materials/terrain/soil/t_dirt_dry_grassy/t_dirt_dry_grassy_ao.png',
      aoMacroTex: '/assets/materials/terrain/grass/t_macro_grass/t_macro_grass_ao.png',
      aoMacroTexSize: 50,
      baseColorBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_b.png',
      baseColorBaseTexSize: 2048,
      baseColorDetailStrength: [0.200000003, 0],
      baseColorDetailTex: '/assets/materials/terrain/soil/t_dirt_dry_grassy/t_dirt_dry_grassy_b.png',
      baseColorMacroStrength: [0.150000006, 0.150000006],
      baseColorMacroTex: '/assets/materials/terrain/grass/t_macro_grass/t_macro_grass_b.png',
      baseColorMacroTexSize: 50,
      detailDistAtten: [0, 0.899999976],
      detailDistances: [0, 0, 30, 60],
      groundmodelName: 'GRASS',
      heightBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_h.png',
      heightBaseTexSize: 2048,
      heightDetailStrength: [1, 0],
      heightDetailTex: '/assets/materials/terrain/soil/t_dirt_dry_grassy/t_dirt_dry_grassy_h.png',
      heightMacroStrength: [0, 1],
      heightMacroTex: '/assets/materials/terrain/grass/t_macro_grass/t_macro_grass_h.png',
      heightMacroTexSize: 50,
      macroDistAtten: [0.349999994, 1],
      macroDistances: [0, 0, 400, 3000],
      normalBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_nm.png',
      normalBaseTexSize: 2048,
      normalDetailStrength: [0.600000024, 0],
      normalDetailTex: '/assets/materials/terrain/soil/t_dirt_dry_grassy/t_dirt_dry_grassy_nm.png',
      normalMacroStrength: [0.400000006, 0.600000024],
      normalMacroTex: '/assets/materials/terrain/grass/t_macro_grass/t_macro_grass_nm.png',
      normalMacroTexSize: 50,
      roughnessBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_r.png',
      roughnessBaseTexSize: 2048,
      roughnessDetailStrength: [0.899999976, 0],
      roughnessDetailTex: '/assets/materials/terrain/soil/t_dirt_dry_grassy/t_dirt_dry_grassy_r.png',
      roughnessMacroStrength: [0.200000003, 0.5],
      roughnessMacroTex: '/assets/materials/terrain/grass/t_macro_grass/t_macro_grass_r.png',
      roughnessMacroTexSize: 50,
    },
  },
  {
    internalName: 'BeachSand',
    template: {
      class: 'TerrainMaterial',
      annotation: 'SAND',
      aoBaseTex: '/levels/gridmap_v2/art/terrains/t_terrain_base_ao.png',
      aoBaseTexSize: 2048,
      aoDetailTex: '/assets/materials/terrain/sand/t_sand/t_sand_ao.png',
      aoMacroTex: '/assets/materials/terrain/soil/macro_clumply/t_macro_clumpy_ao.png',
      baseColorBaseTex: '/levels/gridmap_v2/art/terrains/t_terrain_base_b.png',
      baseColorBaseTexSize: 2048,
      baseColorDetailStrength: [0.25, 0.25],
      baseColorDetailTex: '/assets/materials/terrain/sand/t_sand/t_sand_b.png',
      baseColorMacroStrength: [0.0500000007, 0.100000001],
      baseColorMacroTex: '/assets/materials/terrain/soil/macro_clumply/t_macro_clumpy_b.png',
      detailDistance: 25,
      detailSize: 2,
      detailStrength: 0.5,
      diffuseSize: 50,
      groundmodelName: 'SAND',
      heightBaseTex: '/levels/gridmap_v2/art/terrains/t_terrain_base_h.png',
      heightBaseTexSize: 2048,
      heightDetailTex: '/assets/materials/terrain/sand/t_sand/t_sand_h.png',
      heightMacroTex: '/assets/materials/terrain/soil/macro_clumply/t_macro_clumpy_h.png',
      macroDistance: 1000,
      macroDistances: [0, 10, 100, 3000],
      macroSize: 40,
      macroStrength: 0.5,
      normalBaseTex: '/levels/gridmap_v2/art/terrains/t_terrain_base_nm.png',
      normalBaseTexSize: 2048,
      normalDetailStrength: [0.699999988, 0.150000006],
      normalDetailTex: '/assets/materials/terrain/sand/t_sand/t_sand_nm.png',
      normalMacroStrength: [0.25, 0.25],
      normalMacroTex: '/assets/materials/terrain/soil/macro_clumply/t_macro_clumpy_nm.png',
      roughnessBaseTex: '/levels/gridmap_v2/art/terrains/t_terrain_base_r.png',
      roughnessBaseTexSize: 2048,
      roughnessDetailStrength: [0.300000012, 0.300000012],
      roughnessDetailTex: '/assets/materials/terrain/sand/t_sand/t_sand_r.png',
      roughnessMacroStrength: [0.150000006, 0.5],
      roughnessMacroTex: '/assets/materials/terrain/soil/macro_clumply/t_macro_clumpy_r.png',
    },
  },
  {
    internalName: 'ROCK',
    template: {
      class: 'TerrainMaterial',
      annotation: 'ROCK',
      aoBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_ao.png',
      aoBaseTexSize: 2048,
      aoDetailTex: '/assets/materials/terrain/rock/t_dirt_rocky/t_dirt_rocky_ao.png',
      aoMacroTex: '/assets/materials/terrain/rock/macro_rocky/t_macro_rocky_ao.png',
      aoMacroTexSize: 10,
      baseColorBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_b.png',
      baseColorBaseTexSize: 2048,
      baseColorDetailStrength: [0.25, 0.25],
      baseColorDetailTex: '/assets/materials/terrain/rock/t_dirt_rocky/t_dirt_rocky_b.png',
      baseColorMacroStrength: [0.200000003, 0.300000012],
      baseColorMacroTex: '/assets/materials/terrain/rock/macro_rocky/t_macro_rocky_b.png',
      baseColorMacroTexSize: 10,
      detailDistances: [0, 0, 15, 50],
      groundmodelName: 'ROCK',
      heightBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_h.png',
      heightBaseTexSize: 2048,
      heightDetailTex: '/assets/materials/terrain/rock/t_dirt_rocky/t_dirt_rocky_h.png',
      heightMacroTex: '/assets/materials/terrain/rock/macro_rocky/t_macro_rocky_h.png',
      heightMacroTexSize: 10,
      macroDistances: [0, 10, 100, 3000],
      normalBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_nm.png',
      normalBaseTexSize: 2048,
      normalDetailStrength: [0.400000006, 0.150000006],
      normalDetailTex: '/assets/materials/terrain/rock/t_dirt_rocky/t_dirt_rocky_nm.png',
      normalMacroStrength: [0.800000012, 0.800000012],
      normalMacroTex: '/assets/materials/terrain/rock/macro_rocky/t_macro_rocky_nm.png',
      normalMacroTexSize: 10,
      roughnessBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_r.png',
      roughnessBaseTexSize: 2048,
      roughnessDetailStrength: [0.300000012, 0.300000012],
      roughnessDetailTex: '/assets/materials/terrain/rock/t_dirt_rocky/t_dirt_rocky_r.png',
      roughnessMacroStrength: [0.150000006, 0.5],
      roughnessMacroTex: '/assets/materials/terrain/rock/macro_rocky/t_macro_rocky_r.png',
      roughnessMacroTexSize: 10,
    },
  },
  {
    internalName: 'asphalt',
    template: {
      class: 'TerrainMaterial',
      annotation: 'ASPHALT',
      aoBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_ao.png',
      aoBaseTexSize: 2048,
      aoDetailTex: '/assets/materials/terrain/asphalt/t_asphalt_02/t_asphalt_02_ao.png',
      aoMacroTex: '/assets/materials/terrain/asphalt/macro_asphalt/t_macro_asphalt_ao.png',
      aoMacroTexSize: 80,
      baseColorBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_b.png',
      baseColorBaseTexSize: 2048,
      baseColorDetailStrength: [0.349999994, 0],
      baseColorDetailTex: '/assets/materials/terrain/asphalt/t_asphalt_02/t_asphalt_02_b.png',
      baseColorMacroStrength: [0.300000012, 0.300000012],
      baseColorMacroTex: '/assets/materials/terrain/asphalt/macro_asphalt/t_macro_asphalt_b.png',
      baseColorMacroTexSize: 80,
      groundmodelName: 'ASPHALT',
      heightBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_h.png',
      heightBaseTexSize: 2048,
      heightDetailTex: '/assets/materials/terrain/asphalt/t_asphalt_02/t_asphalt_02_h.png',
      heightMacroTex: '/assets/materials/terrain/asphalt/macro_asphalt/t_macro_asphalt_h.png',
      heightMacroTexSize: 80,
      macroDistances: [0, 10, 100, 3000],
      normalBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_nm.png',
      normalBaseTexSize: 2048,
      normalDetailStrength: [0.800000012, 0.200000003],
      normalDetailTex: '/assets/materials/terrain/asphalt/t_asphalt_02/t_asphalt_02_nm.png',
      normalMacroStrength: [0.800000012, 0.800000012],
      normalMacroTex: '/assets/materials/terrain/asphalt/macro_asphalt/t_macro_asphalt_nm.png',
      normalMacroTexSize: 80,
      roughnessBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_r.png',
      roughnessBaseTexSize: 2048,
      roughnessDetailStrength: [0.699999988, 0.5],
      roughnessDetailTex: '/assets/materials/terrain/asphalt/t_asphalt_02/t_asphalt_02_r.png',
      roughnessMacroStrength: [0.699999988, 0.699999988],
      roughnessMacroTex: '/assets/materials/terrain/asphalt/macro_asphalt/t_macro_asphalt_r.png',
      roughnessMacroTexSize: 80,
    },
  },
  {
    internalName: 'GRAVEL',
    template: {
      class: 'TerrainMaterial',
      aoBaseTex: '/levels/Utah/art/terrains/t_terrain_base_ao.png',
      aoBaseTexSize: 2048,
      aoDetailTex: '/assets/materials/terrain/soil/t_gravels/t_gravels_ao.png',
      aoDetailTexSize: 2,
      aoMacroTex: '/assets/materials/terrain/soil/macro_clumply/t_macro_clumpy_ao.png',
      aoMacroTexSize: 10,
      baseColorBaseTex: '/levels/Utah/art/terrains/t_terrain_base_b.png',
      baseColorBaseTexSize: 2048,
      baseColorDetailStrength: [0.3, 0.3],
      baseColorDetailTex: '/assets/materials/terrain/soil/t_gravels/t_gravels_b.png',
      baseColorDetailTexSize: 2,
      baseColorMacroStrength: [0.1, 0.25],
      baseColorMacroTex: '/assets/materials/terrain/soil/macro_clumply/t_macro_clumpy_b.png',
      baseColorMacroTexSize: 10,
      detailDistAtten: [1, 1],
      detailDistances: [0, 0, 50, 100],
      groundmodelName: 'GRAVEL',
      heightBaseTex: '/levels/Utah/art/terrains/t_terrain_base_h.png',
      heightBaseTexSize: 2048,
      heightDetailTex: '/assets/materials/terrain/soil/t_gravels/t_gravels_h.png',
      heightDetailTexSize: 2,
      heightMacroTex: '/assets/materials/terrain/soil/macro_clumply/t_macro_clumpy_h.png',
      heightMacroTexSize: 10,
      macroDistAtten: [0, 1],
      macroDistances: [0, 10, 100, 3000],
      normalBaseTex: '/levels/Utah/art/terrains/t_terrain_base_nm.png',
      normalBaseTexSize: 2048,
      normalDetailStrength: [0.4, 0.15],
      normalDetailTex: '/assets/materials/terrain/soil/t_gravels/t_gravels_nm.png',
      normalDetailTexSize: 2,
      normalMacroStrength: [0.1, 0.7],
      normalMacroTex: '/assets/materials/terrain/soil/macro_clumply/t_macro_clumpy_nm.png',
      normalMacroTexSize: 10,
      roughnessBaseTex: '/levels/Utah/art/terrains/t_terrain_base_r.png',
      roughnessBaseTexSize: 2048,
      roughnessDetailStrength: [0.35, 0.35],
      roughnessDetailTex: '/assets/materials/terrain/soil/t_gravels/t_gravels_r.png',
      roughnessDetailTexSize: 2,
      roughnessMacroStrength: [0.15, 0.5],
      roughnessMacroTex: '/assets/materials/terrain/soil/macro_clumply/t_macro_clumpy_r.png',
      roughnessMacroTexSize: 10,
    },
  },
  {
    internalName: 'Concrete',
    template: {
      class: 'TerrainMaterial',
      annotation: 'ASPHALT',
      aoBaseTex: '/levels/gridmap_v2/art/terrains/t_terrain_base_ao.png',
      aoBaseTexSize: 2048,
      aoDetailTex: '/assets/materials/terrain/concrete/concrete/t_concrete_damaged_ao.png',
      aoMacroTex: '/assets/materials/terrain/soil/macro_holes/t_macro_holes_ao.png',
      aoMacroTexSize: 40,
      baseColorBaseTex: '/levels/gridmap_v2/art/terrains/t_terrain_base_b.png',
      baseColorBaseTexSize: 2048,
      baseColorDetailStrength: [0.25, 0.25],
      baseColorDetailTex: '/assets/materials/terrain/concrete/concrete/t_concrete_damaged_b.png',
      baseColorMacroStrength: [0.100000001, 0.100000001],
      baseColorMacroTex: '/assets/materials/terrain/soil/macro_holes/t_macro_holes_b.png',
      baseColorMacroTexSize: 40,
      detailDistance: 25,
      detailSize: 2,
      detailStrength: 0.5,
      diffuseSize: 50,
      groundmodelName: 'ASPHALT',
      heightBaseTex: '/levels/gridmap_v2/art/terrains/t_terrain_base_h.png',
      heightBaseTexSize: 2048,
      heightDetailTex: '/assets/materials/terrain/concrete/concrete/t_concrete_damaged_h.png',
      heightMacroTex: '/assets/materials/terrain/soil/macro_holes/t_macro_holes_h.png',
      heightMacroTexSize: 40,
      macroDistance: 1000,
      macroDistances: [0, 10, 100, 3000],
      macroSize: 40,
      macroStrength: 0.5,
      normalBaseTex: '/levels/gridmap_v2/art/terrains/t_terrain_base_nm.png',
      normalBaseTexSize: 2048,
      normalDetailStrength: [0.699999988, 0.150000006],
      normalDetailTex: '/assets/materials/terrain/concrete/concrete/t_concrete_damaged_nm.png',
      normalMacroStrength: [0.100000001, 0.100000001],
      normalMacroTex: '/assets/materials/terrain/soil/macro_holes/t_macro_holes_nm.png',
      normalMacroTexSize: 40,
      roughnessBaseTex: '/levels/gridmap_v2/art/terrains/t_terrain_base_r.png',
      roughnessBaseTexSize: 2048,
      roughnessDetailStrength: [0.600000024, 0.600000024],
      roughnessDetailTex: '/assets/materials/terrain/concrete/concrete/t_concrete_damaged_r.png',
      roughnessMacroStrength: [0.150000006, 0.5],
      roughnessMacroTex: '/assets/materials/terrain/soil/macro_holes/t_macro_holes_r.png',
      roughnessMacroTexSize: 40,
    },
  },
];

// Lawn: east_coast's t_grass_01 (the green mown lawn official towns use,
// west_coast's grass2) in every region: parks and greens are watered.
REFERENCE_MATERIALS.push({ internalName: 'Lawn', template: { ...REFERENCE_MATERIALS[0].template } });

// Snow: the game's own snow ground since 0.41 (North Cascades, levels/snowy_mountain `snow`: ground model SNOW, deep
// snow with drag). Its strengths and distances as there. The textures from the game's shared /assets only: that level's
// own snow textures sit in its folder, and a TerrainMaterial must not reach into another level's folder (see
// resolveReferenceMaterialsForBiome). The snow's sparkle and grain (normal, roughness) are the shared snow detail the
// level itself uses; the colour is the base texture's, painted snow-white there (osmTexture.js paintLandCoverSnow).
REFERENCE_MATERIALS.push({
  internalName: 'Snow',
  template: {
    class: 'TerrainMaterial',
    annotation: 'SNOW',
    aoBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_ao.png',
    aoBaseTexSize: 2048,
    baseColorBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_b.png',
    baseColorBaseTexSize: 2048,
    // (every texture slot filled, with real PNGs from the shared /assets: an empty slot logs "Missing Terrain
    // texture: /" for each and leaves coloured specks in the snow up close (seen in game, 2026-12-15). The colour
    // slots are at strength 0; the macro is the shared sand's soft dunes, as drifts.)
    aoDetailStrength: [0, 0],
    aoDetailTex: '/assets/materials/terrain/asphalt/t_asphalt_02/t_asphalt_02_ao.png',
    aoMacroStrength: [0.5, 0],
    aoMacroTex: '/assets/materials/terrain/sand/t_macro_sand/t_macro_sand_ao.png',
    aoMacroTexSize: 120,
    baseColorDetailStrength: [0, 0],
    baseColorDetailTex: '/assets/materials/terrain/asphalt/t_asphalt_02/t_asphalt_02_b.png',
    baseColorMacroStrength: [0, 0],
    baseColorMacroTex: '/assets/materials/terrain/sand/t_macro_sand/t_macro_sand_b.png',
    baseColorMacroTexSize: 120,
    detailDistances: [0, 0, 25, 40],
    groundmodelName: 'SNOW',
    heightDetailTex: '/assets/materials/terrain/asphalt/t_asphalt_02/t_asphalt_02_h.png',
    heightMacroTex: '/assets/materials/terrain/sand/t_macro_sand/t_macro_sand_h.png',
    heightMacroTexSize: 120,
    normalMacroStrength: [0.5, 0.300000012],
    normalMacroTex: '/assets/materials/terrain/sand/t_macro_sand/t_macro_sand_nm.png',
    normalMacroTexSize: 120,
    roughnessMacroStrength: [0, 0],
    roughnessMacroTex: '/assets/materials/terrain/sand/t_macro_sand/t_macro_sand_r.png',
    roughnessMacroTexSize: 120,
    heightBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_h.png',
    heightBaseTexSize: 2048,
    normalBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_nm.png',
    normalBaseTexSize: 2048,
    normalDetailStrength: [0.300000012, 0],
    normalDetailTex: '/assets/materials/decalroad/snow/t_snow_detail/t_snow_details_nm.png',
    roughnessBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_r.png',
    roughnessBaseTexSize: 2048,
    roughnessDetailStrength: [1, 0],
    roughnessDetailTex: '/assets/materials/decalroad/snow/t_snow_detail/t_snow_details_r.png',
  },
});

// SnowPacked and Ice: the ground under a road of packed snow or ice. North Cascades' `snow_packed` (its asphalt
// detail from the shared /assets, ground model SNOW_PACKED: "packed snow roads, no depth effect" in the game's
// groundmodels.json); Ice the same ground with the ICE ground model (that level's own ice textures sit in its
// folder). What the road looks like is its decal's (beamngRoadStyles.js UNPAVED_ROAD_MATERIALS snow, ice).
const SNOW_PACKED_TEMPLATE = {
  class: 'TerrainMaterial',
  annotation: 'ASPHALT',
  aoBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_ao.png',
  aoBaseTexSize: 2048,
  aoDetailTex: '/assets/materials/terrain/asphalt/t_asphalt_02/t_asphalt_02_ao.png',
  aoMacroTex: '/assets/materials/terrain/asphalt/macro_asphalt/t_macro_asphalt_ao.png',
  aoMacroTexSize: 40,
  baseColorBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_b.png',
  baseColorBaseTexSize: 2048,
  baseColorDetailStrength: [0.5, 0.25],
  baseColorDetailTex: '/assets/materials/terrain/asphalt/t_asphalt_02/t_sm_asphalt_02_b.png',
  baseColorMacroTex: '/assets/materials/terrain/asphalt/macro_asphalt/t_sm_macro_asphalt_b.png',
  baseColorMacroTexSize: 40,
  groundmodelName: 'SNOW_PACKED',
  heightBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_h.png',
  heightBaseTexSize: 2048,
  heightDetailTex: '/assets/materials/terrain/asphalt/t_asphalt_02/t_asphalt_02_h.png',
  heightMacroTex: '/assets/materials/terrain/asphalt/macro_asphalt/t_macro_asphalt_h.png',
  heightMacroTexSize: 40,
  macroDistances: [0, 10, 100, 3000],
  normalBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_nm.png',
  normalBaseTexSize: 2048,
  normalDetailStrength: [0.5, 0.150000006],
  normalDetailTex: '/assets/materials/terrain/asphalt/t_asphalt_02/t_asphalt_02_nm.png',
  normalMacroStrength: [0.200000003, 0.200000003],
  normalMacroTex: '/assets/materials/terrain/asphalt/macro_asphalt/t_macro_asphalt_nm.png',
  normalMacroTexSize: 40,
  roughnessBaseTex: '/levels/east_coast_usa/art/terrains/t_terrain_base_r.png',
  roughnessBaseTexSize: 2048,
  roughnessDetailStrength: [0.5, 0.150000006],
  roughnessDetailTex: '/assets/materials/terrain/asphalt/t_asphalt_02/t_sm_asphalt_02_r.png',
  roughnessMacroStrength: [0.5, 0.5],
  roughnessMacroTex: '/assets/materials/terrain/asphalt/macro_asphalt/t_macro_asphalt_r.png',
  roughnessMacroTexSize: 40,
};
REFERENCE_MATERIALS.push({ internalName: 'SnowPacked', template: SNOW_PACKED_TEMPLATE });
REFERENCE_MATERIALS.push({ internalName: 'Ice', template: { ...SNOW_PACKED_TEMPLATE, groundmodelName: 'ICE' } });

function normalizeLevelName(value) {
  return String(value || '').toLowerCase();
}

function normalizeMaterialName(value) {
  return String(value || '').trim().toLowerCase();
}

function findFallbackReferenceMaterial(semanticName) {
  const candidates = getTerrainSemanticCandidates(semanticName);
  for (const candidate of candidates) {
    const normalizedCandidate = normalizeMaterialName(candidate);
    const ref = REFERENCE_MATERIALS.find(({ internalName }) => normalizeMaterialName(internalName) === normalizedCandidate);
    if (ref) return cloneMaterialTemplate(ref.template);
  }
  const ref = REFERENCE_MATERIALS.find(({ internalName }) => normalizeMaterialName(internalName) === normalizeMaterialName(semanticName));
  return ref ? cloneMaterialTemplate(ref.template) : null;
}

// Per-biome slot resolution against the generated 0.39 library: semantics are
// pre-resolved per level offline (scripts/build-terrain-material-library.py),
// and every detail/macro texture is a core /assets/... path — TerrainMaterial
// must never reference another level's folder (TerrainCellMaterial does not
// resolve .link redirects, and cross-level files move between game versions).
function resolveReferenceMaterialsForBiome(biome) {
  const levelFallbacks = getTerrainLevelFallbacks(biome).map(normalizeLevelName);
  return MATERIAL_NAMES_LIST.slice(1).map((semanticName) => {
    for (const levelName of levelFallbacks) {
      const template = TERRAIN_MATERIAL_LIBRARY[levelName]?.[semanticName];
      if (template) return { internalName: semanticName, template: cloneMaterialTemplate(template) };
    }
    const fallbackTemplate = findFallbackReferenceMaterial(semanticName);
    return {
      internalName: semanticName,
      template: fallbackTemplate ?? {},
    };
  });
}

// ── OSM → road material + width ────────────────────────────────────────────
const ROAD_STYLE = {
  motorway:       { mat: 5, halfWidthM: 9.0 },
  motorway_link:  { mat: 5, halfWidthM: 5.0 },
  trunk:          { mat: 5, halfWidthM: 8.0 },
  trunk_link:     { mat: 5, halfWidthM: 5.0 },
  primary:        { mat: 5, halfWidthM: 7.0 },
  primary_link:   { mat: 5, halfWidthM: 4.0 },
  secondary:      { mat: 5, halfWidthM: 6.0 },
  secondary_link: { mat: 5, halfWidthM: 3.5 },
  tertiary:       { mat: 5, halfWidthM: 5.0 },
  tertiary_link:  { mat: 5, halfWidthM: 3.0 },
  residential:    { mat: 5, halfWidthM: 4.0 },
  living_street:  { mat: 5, halfWidthM: 3.0 },
  unclassified:   { mat: 5, halfWidthM: 4.0 },
  road:           { mat: 5, halfWidthM: 4.0 },
  service:        { mat: 5, halfWidthM: 2.5 },
  raceway:        { mat: 5, halfWidthM: 6.0 },
  busway:         { mat: 5, halfWidthM: 4.0 },
  pedestrian:     { mat: 7, halfWidthM: 4.0 },
  track:          { mat: 6, halfWidthM: 2.5 },
  footway:        { mat: 7, halfWidthM: 1.2 },
  // (a flight of steps: concrete under it, as wide as the flight (stepFlights.js), no grass growing up through the
  // treads; it fell to the ground's grass: sidewalk test level, 2026-11-24)
  steps:          { mat: 7, halfWidthM: 1.0 },
  // (asphaltPath: the ground under it is asphalt unless its surface=* says otherwise, as its decal is drawn
  // (beamngPedestrian.js): concrete under an asphalt cycle path showed grey along its edges and from a distance, where
  // the decal fades out: thecoachtoma, 2026-12-05. As wide as the decal, 2.5 m)
  cycleway:       { mat: 7, halfWidthM: 1.25, asphaltPath: true },
  path:           { mat: 6, halfWidthM: 1.0 },
};

// Linear waterway types → half-width in metres for terrain-layer rasterisation.
const WATERWAY_STYLE = {
  river:  { halfWidthM: 10.0 },
  canal:  { halfWidthM:  6.0 },
  stream: { halfWidthM:  1.75 },
  drain:  { halfWidthM:  1.25 },
  ditch:  { halfWidthM:  0.75 },
};

const CONCRETE_LANDUSES = new Set(['commercial', 'industrial', 'retail']);

// ── Coordinate conversion ──────────────────────────────────────────────────

/**
 * Convert WGS84 lat/lng to terrain pixel coordinates.
 * Terrain space: (0,0) = SW corner, px increases eastward, py increases northward.
 * Layer map index = py * size + px  (row-major, bottom-left origin).
 */
export function geoToTerrainPx(lat, lng, bounds, size) {
  // Linear lat/lng box-stretch, matching the OSM base texture (osmTexture.js)
  // and geoToWorld() object placement — all three share this mapping so material
  // carves line up with the drawn texture and the placed decal roads. SW origin
  // (py northward).
  // (a turned map: along its own axes, services/mapFrame.js frameUV; the box stretch drew the material layer square to
  // the box round it while the roads and texture turned (the user, in game, 2026-11-28))
  let normX; let normY;
  if (isTurned(bounds)) { const q = frameUV(bounds, lat, lng); normX = q.u; normY = 1 - q.v; }
  else { normX = (lng - bounds.west) / (bounds.east - bounds.west); normY = (lat - bounds.south) / (bounds.north - bounds.south); }
  return {
    // (the game's grid, services/terrainLookup.js: sample c at c squares from the west / south edge)
    px: Math.max(0, Math.min(size - 1, Math.round(normX * size))),
    py: Math.max(0, Math.min(size - 1, Math.round(normY * size))),
  };
}

// ── Rasterization ──────────────────────────────────────────────────────────

/**
 * Rasterize a thick line segment into the layer map using distance-to-segment.
 */
function rasterizeSegment(layerMap, size, x0, y0, x1, y1, halfPx, matIdx, onlyOver = null) {
  const dx = x1 - x0, dy = y1 - y0;
  const segLen2 = dx * dx + dy * dy;
  const r2 = halfPx * halfPx;
  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - halfPx));
  const maxX = Math.min(size - 1, Math.ceil(Math.max(x0, x1) + halfPx));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - halfPx));
  const maxY = Math.min(size - 1, Math.ceil(Math.max(y0, y1) + halfPx));
  for (let y = minY; y <= maxY; y++) {
    const row = y * size;
    for (let x = minX; x <= maxX; x++) {
      let dist2;
      if (segLen2 < 1e-9) {
        const ex = x - x0, ey = y - y0;
        dist2 = ex * ex + ey * ey;
      } else {
        const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / segLen2));
        const ex = x - (x0 + t * dx), ey = y - (y0 + t * dy);
        dist2 = ex * ex + ey * ey;
      }
      if (dist2 <= r2 && (!onlyOver || onlyOver.has(layerMap[row + x]))) layerMap[row + x] = matIdx;
    }
  }
}

/**
 * Scanline-fill a polygon ring (array of {px,py} in terrain space) with materialIndex.
 */
function rasterizePolygon(layerMap, size, ring, matIdx) {
  if (ring.length < 3) return;
  const n = ring.length;
  let minY = size, maxY = 0;
  for (const p of ring) {
    if (p.py < minY) minY = p.py;
    if (p.py > maxY) maxY = p.py;
  }
  minY = Math.max(0, Math.floor(minY));
  maxY = Math.min(size - 1, Math.ceil(maxY));

  for (let y = minY; y <= maxY; y++) {
    const sy = y + 0.5;
    const xs = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const y0 = ring[i].py, y1 = ring[j].py;
      if ((y0 <= sy && y1 > sy) || (y1 <= sy && y0 > sy)) {
        xs.push(ring[i].px + (sy - y0) / (y1 - y0) * (ring[j].px - ring[i].px));
      }
    }
    xs.sort((a, b) => a - b);
    const row = y * size;
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.max(0, Math.ceil(xs[k]));
      const x1 = Math.min(size - 1, Math.floor(xs[k + 1]));
      for (let x = x0; x <= x1; x++) layerMap[row + x] = matIdx;
    }
  }
}

/**
 * Return material index for an OSM area/polygon feature, or -1 if unrecognized.
 */
const LAWN = 9;
// a parking bay's paint from its aisle's surface= (untagged: asphalt)
function bayMaterial(surface) {
  if (surface === 'concrete' || surface === 'paving_stones' || surface === 'sett') return 7;
  if (surface === 'gravel' || surface === 'fine_gravel' || surface === 'compacted' || surface === 'pebblestone') return 6;
  if (surface === 'dirt' || surface === 'ground' || surface === 'earth' || surface === 'unpaved' || surface === 'sand') return 2;
  if (surface === 'grass' || surface === 'grass_paver') return LAWN;
  return 5;
}
function inPxRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]; const b = ring[j];
    if ((a.py > y) !== (b.py > y) && x < ((b.px - a.px) * (y - a.py)) / ((b.py - a.py) || 1e-12) + a.px) inside = !inside;
  }
  return inside;
}
// osmTexture.js GROUND_CLASSES 'grass' (green, not dry) and 'trees': a
// yard's lawn runs on under its trees (left out, every crown and house
// shadow was a patch of weedy field grass in the lawn)
const YARD_LAWN_CLASSES = new Set([0, 1]);
// outside the desert looks also 'dry': a lawn in a dry spell or a winter
// photo (Florida's are straw-coloured in the imagery); in a desert town dry
// ground is the gravel or dirt yard itself
const YARD_LAWN_CLASSES_GREEN_REGION = new Set([0, 1, 2]);
export function areaMatIndex(feature) {
  const t = feature.tags || {};
  const nat = t.natural, lu = t.landuse, lei = t.leisure, am = t.amenity, sur = t.surface;

  // golf course parts: sand traps, mown tees / greens / fairways, long rough
  if (t.golf === 'bunker') return 3;
  if (t.golf === 'green' || t.golf === 'tee' || t.golf === 'fairway' || t.golf === 'driving_range') return LAWN;
  if (t.golf === 'rough') return 1;
  if (t.golf === 'water_hazard' || t.golf === 'lateral_water_hazard') return -1;

  if (nat === 'grass' || nat === 'meadow') return 1;
  if (nat === 'grassland') return 1;
  if (nat === 'wood') return 1;
  // Scrub-like cover gets the dry dirt_grass paint (+ its own groundcover).
  if (nat === 'scrub' || nat === 'heath' || nat === 'shrubbery' || nat === 'shrub') return 8;
  if (nat === 'sand' || nat === 'beach' || nat === 'dune') return 3;
  if (nat === 'bare_rock' || nat === 'rock' || nat === 'scree' || nat === 'cliff') return 4;
  if (nat === 'shingle') return 4;
  // (a mapped glacier: snow and ice, the game's SNOW ground since 0.41. It fell through to the land cover before.)
  if (nat === 'glacier') return SNOW_MAT;
  if (nat === 'mud') return 2;
  if (nat === 'water' || nat === 'wetland') return -1;

  if (lu === 'village_green' || lu === 'recreation_ground' || lu === 'cemetery') return LAWN;
  if (lu === 'grass' || lu === 'meadow') return 1;
  if (lu === 'allotments') return 1;
  if (lu === 'orchard' || lu === 'vineyard') return 1;
  if (lu === 'forest' || lu === 'wood') return 1;
  if (lu === 'religious') return LAWN;
  if (lu === 'greenfield') return 1;
  if (lu === 'farmland' || lu === 'farmyard' || lu === 'greenhouse_horticulture') return 2;
  if (lu === 'brownfield' || lu === 'construction' || lu === 'landfill') return 2;
  if (lu === 'military') return 2;
  if (CONCRETE_LANDUSES.has(lu)) return 7;
  if (lu === 'garages') return 5;
  if (lu === 'residential') return 1;
  if (lu === 'quarry') return 4;
  if (lu === 'railway') return 6;
  if (lu === 'reservoir' || lu === 'basin') return -1;
  // (a railway platform's area is paving: left to the default it stayed Grass under the base texture's paving and
  // grew grass. Found by the coverage level, 2026-11-24)
  if ((t.railway === 'platform' || t.public_transport === 'platform') && !sur) return 7;

  // a pitch by its surface (clay, tartan, sand: further down), else turf
  if (lei === 'pitch' && sur && sur !== 'grass') { /* by surface below */ } else if (lei === 'pitch') return LAWN;
  if (lei === 'park' || lei === 'garden' || lei === 'playground' || lei === 'dog_park') return LAWN;
  if (lei === 'recreation_ground' || lei === 'golf_course') return LAWN;
  if (lei === 'nature_reserve' || lei === 'common') return 1;
  if (lei === 'sports_centre' || lei === 'stadium') return 7;
  if (lei === 'beach_resort') return 3;
  if (lei === 'track') return 5;

  // car parks by their surface; asphalt when untagged (most are). Garages and
  // underground decks are not the ground: their building or what is on top.
  if (am === 'parking') {
    const kind = t.parking;
    if (kind === 'multi-storey' || kind === 'underground' || kind === 'rooftop') return -1;
    if (sur === 'concrete' || sur === 'concrete:plates' || sur === 'paving_stones' || sur === 'sett' || sur === 'bricks') return 7;
    // (unpaved, untold how: gravel, the usual unpaved car park; it was cracked dirt, St. Augustine 2026-12-03)
    if (sur === 'gravel' || sur === 'fine_gravel' || sur === 'pebblestone' || sur === 'compacted' || sur === 'unpaved') return 6;
    if (sur === 'dirt' || sur === 'ground' || sur === 'earth' || sur === 'sand') return 2;
    if (sur === 'grass' || sur === 'grass_paver') return LAWN;
    return 5;
  }
  if (am === 'fuel') return 5;

  if (sur === 'asphalt' || sur === 'paved') return 5;
  if (sur === 'concrete') return 7;
  if (sur === 'gravel' || sur === 'dirt' || sur === 'unpaved' || sur === 'compacted') return 6;
  if (sur === 'grass') return 1;
  if (sur === 'sand') return 3;

  return -1;
}

// ── OSM layer map builder ──────────────────────────────────────────────────

/**
 * Vegetation in a satellite pixel: the green and yellow-green branches of
 * colorToMaterialIndex, without its permissive grey / fallback-to-grass ones.
 */
export function isVegetationColor(r, g, b) {
  const max = Math.max(r, g, b) / 255;
  const delta = max - Math.min(r, g, b) / 255;
  if (max < 0.15 || delta <= 0) return false;
  const s = delta / max;
  const rn = r / 255, gn = g / 255, bn = b / 255;
  let h;
  if (max === rn) h = ((gn - bn) / delta % 6) * 60;
  else if (max === gn) h = ((bn - rn) / delta + 2) * 60;
  else h = ((rn - gn) / delta + 4) * 60;
  if (h < 0) h += 360;
  return (h >= 60 && h <= 160 && s > 0.12) || (h >= 40 && h < 60 && s > 0.1 && max > 0.35);
}

export function buildOSMLayerMap(terrainData, worldSize, vegetationMask = null, { groundClasses = null, dryLook = false, parkingBays = [] } = {}) {
  const { width: size, bounds, osmFeatures = [] } = terrainData;
  const metersPerPixel = worldSize / size;
  const layerMap = new Uint8Array(size * size);

  // Linear projection shared with the OSM base texture + geoToWorld placement.
  const toPx = (lat, lng) => geoToTerrainPx(lat, lng, bounds, size);

  // 1. Paint area polygons (painted first; roads go on top, paintRoadFootprints),
  // largest first: the green on its golf course, the park in its town.
  const areas = [];
  const residential = [];
  const concreteLand = []; const pavedInside = [];   // (1c: commercial / retail / industrial land, and paving mapped on it)
  for (const feature of osmFeatures) {
    if (feature.type === 'road' || feature.type === 'cliff') continue;   // (cliff lines: rock strip below)
    if (feature.tags?.landuse === 'residential' && feature.geometry?.length >= 3) residential.push(feature.geometry.map(pt => toPx(pt.lat, pt.lng)));
    if (feature.geometry?.length >= 3) {
      if (CONCRETE_LANDUSES.has(feature.tags?.landuse)) concreteLand.push(feature.geometry.map(pt => toPx(pt.lat, pt.lng)));
      else if (areaMatIndex(feature) === 7) pavedInside.push(feature.geometry.map(pt => toPx(pt.lat, pt.lng)));
    }
    const matIdx = areaMatIndex(feature);
    if (matIdx < 0 || !feature.geometry?.length) continue;
    const ring = feature.geometry.map(pt => toPx(pt.lat, pt.lng));
    let a = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j].px * ring[i].py - ring[i].px * ring[j].py;
    areas.push({ ring, matIdx, area: Math.abs(a) });
  }
  areas.sort((p, q) => q.area - p.area);
  for (const { ring, matIdx } of areas) rasterizePolygon(layerMap, size, ring, matIdx);

  // 1a. Ground no OSM area covers, from what really covers it (ESA
  // WorldCover, 10 m, read while generating: terrainData.landCover): grass
  // Grass, fields Dirt (as OSM farmland), woods, scrub, wetland and tundra a forest floor
  // (DirtGrass), bare ground Dirt (rock on a slope over ~25°), snow and ice
  // rock (no snow material ships); built-up, water and no data left to the
  // satellite's vegetation (1b). Most land outside towns has no OSM area:
  // the Alps above the woods, deserts, farmland.
  const lc = terrainData.landCover;
  let noGreen = null;   // ground under water: never painted grass below
  if (lc?.grid && lc.grid.length === lc.n * lc.n) {
    const { grid, n } = lc;
    // (OSM's rock and scree areas only where the land cover is bare too:
    // elsewhere left to it below, worldCover.js osmRockAllowed)
    let unrocked = 0;
    for (let y = 0; y < size; y++) {
      const gy = Math.min(n - 1, Math.floor(((size - 1 - y) / size) * n)) * n;
      for (let x = 0, k = y * size; x < size; x++, k++) {
        if (layerMap[k] === 4 && !osmRockAllowed(grid[gy + Math.min(n - 1, Math.floor((x / size) * n))])) { layerMap[k] = 0; unrocked++; }
      }
    }
    if (unrocked) console.log(`[OSM Materials] OSM rock areas over grass or woods (ESA WorldCover) left to the land cover: ${(unrocked / (size * size) * 100).toFixed(1)}% of the terrain.`);
    const hmLc = terrainData.heightMap?.length === size * size ? terrainData.heightMap : null;
    const byClass = new Int16Array(256).fill(-1);
    byClass[10] = 8; byClass[95] = 8; byClass[20] = 8; byClass[90] = 8; byClass[100] = 8;
    byClass[30] = 1; byClass[40] = 2;   // (fields as OSM farmland is painted: bare cultivated ground)
    byClass[60] = 2; byClass[70] = 4;
    // (water: bare ground under it, which the satellite's greenery (1b) may
    // not turn to grass: grass and weeds grew across the seabed)
    byClass[80] = 0;
    const anySnow = hasLandCoverSnow(lc); let snowPx = 0; let snowSteep = 0; let snowEdge = 0;
    let filled = 0;
    for (let y = 0; y < size; y++) {
      const gy = Math.min(n - 1, Math.floor(((size - 1 - y) / size) * n)) * n;   // (north-up)
      const row = y * size;
      for (let x = 0; x < size; x++) {
        const k = row + x;
        if (layerMap[k] !== 0) continue;
        const cls = grid[gy + Math.min(n - 1, Math.floor((x / size) * n))];
        let m = byClass[cls];
        // (permanent snow and ice: Snow inside the snow's edge (worldCover.js snowShareAt, smooth between the 10 m
        // cells), rock where the ground is too steep to hold it, over 50 degrees. Water stays water.)
        if (anySnow && cls !== 80) {
          const share = snowShareAt(grid, n, ((size - 1 - y + 0.5) / size) * n, ((x + 0.5) / size) * n);
          if (share >= SNOW_SHARE_MIN) {
            m = SNOW_MAT;
            if (hmLc && x > 0 && y > 0 && x < size - 1 && y < size - 1) {
              const gx = (hmLc[k + 1] - hmLc[k - 1]) / (2 * metersPerPixel); const gz = (hmLc[k + size] - hmLc[k - size]) / (2 * metersPerPixel);
              if (gx * gx + gz * gz > SNOW_MAX_GRADIENT2) { m = 4; snowSteep++; }
            }
            if (m === SNOW_MAT) snowPx++;
            layerMap[k] = m; filled++;
            continue;
          }
          if (cls === 70) { m = 4; snowEdge++; }   // (a snow cell outside the smoothed edge: the rock beside it)
        }
        if (m < 0) continue;
        if (cls === 80) { (noGreen ||= new Uint8Array(size * size))[k] = 1; continue; }
        // (bare ground on a slope: scree and rock)
        if (m === 2 && hmLc && x > 0 && y > 0 && x < size - 1 && y < size - 1) {
          const gx = (hmLc[k + 1] - hmLc[k - 1]) / (2 * metersPerPixel); const gz = (hmLc[k + size] - hmLc[k - size]) / (2 * metersPerPixel);
          if (gx * gx + gz * gz > 0.22) m = 4;
        }
        layerMap[k] = m; filled++;
      }
    }
    if (filled) console.log(`[OSM Materials] Land cover (ESA WorldCover) on unmapped ground: ${(filled / (size * size) * 100).toFixed(1)}% of the terrain.`);
    console.log(anySnow
      ? `[OSM Materials] Permanent snow and ice (ESA WorldCover): ${(snowPx / (size * size) * 100).toFixed(2)}% of the terrain painted Snow (ground model SNOW); ${snowSteep} px too steep to hold snow (over 50 degrees) and ${snowEdge} px outside the smoothed snow edge left rock.`
      : '[OSM Materials] Permanent snow and ice: none in the land cover here, no Snow painted from it (a mapped glacier still is).');
  }

  // 1b. Ground no OSM area covers stays DefaultMaterial, where no grass
  // grows. Where the satellite shows vegetation there (unmapped lawns, woods
  // and fields: 93 % of the unmapped ground round a 16k Salt Lake County
  // spawn), paint Grass so the GroundCover fills it. Water still overrides.
  if (vegetationMask?.data && vegetationMask.size > 0) {
    const { data: veg, size: ms } = vegetationMask;
    const scale = ms / size;
    for (let y = 0; y < size; y++) {
      const my = Math.min(ms - 1, Math.floor((size - 1 - y) * scale)) * ms; // mask is north-up
      const row = y * size;
      for (let x = 0; x < size; x++) {
        if (layerMap[row + x] === 0 && !noGreen?.[row + x] && veg[my + Math.min(ms - 1, Math.floor(x * scale))]) layerMap[row + x] = 1;
      }
    }
  }

  // 1c. Residential yards: Lawn where they are lawn. With the satellite's
  // ground classes, the cells it shows as green grass or trees (not the gravel yards
  // of a desert town, the driveways or the bare lots); without, all the
  // residential grass outside the desert looks.
  if (residential.length && (groundClasses || !dryLook)) {
    const yard = new Uint8Array(size * size);
    for (const ring of residential) rasterizePolygon(yard, size, ring, 1);
    const g = groundClasses?.cls?.length === groundClasses?.w * groundClasses?.h ? groundClasses : null;
    const lawnClasses = dryLook ? YARD_LAWN_CLASSES : YARD_LAWN_CLASSES_GREEN_REGION;
    for (let y = 0; y < size; y++) {
      const gy = g ? Math.min(g.h - 1, Math.floor(((size - 1 - y) / size) * g.h)) * g.w : 0;   // classes are north-up
      const row = y * size;
      for (let x = 0; x < size; x++) {
        const i = row + x;
        if (!yard[i] || (layerMap[i] !== 1 && layerMap[i] !== 0)) continue;
        if (g ? lawnClasses.has(g.cls[gy + Math.min(g.w - 1, Math.floor((x / size) * g.w))]) : layerMap[i] === 1) layerMap[i] = LAWN;
      }
    }
  }

  // 1c'. Commercial, retail and industrial land: concrete where it is built over, lawn where the satellite's ground
  // classes show grass or trees (the user, 2026-12-02: "commercial areas can definitely have grassy knolls"; the whole
  // land use was concrete). Only the land use's own concrete: paving, sports grounds and platforms mapped on it stay.
  // Without the satellite's classes: concrete, as before.
  if (concreteLand.length && groundClasses?.cls?.length === groundClasses?.w * groundClasses?.h) {
    const land = new Uint8Array(size * size); const paved = new Uint8Array(size * size);
    for (const ring of concreteLand) rasterizePolygon(land, size, ring, 1);
    for (const ring of pavedInside) rasterizePolygon(paved, size, ring, 1);
    const g = groundClasses; const lawnClasses = dryLook ? YARD_LAWN_CLASSES : YARD_LAWN_CLASSES_GREEN_REGION;
    let greened = 0; let landCells = 0;
    for (let y = 0; y < size; y++) {
      const gy = Math.min(g.h - 1, Math.floor(((size - 1 - y) / size) * g.h)) * g.w;   // classes are north-up
      const row = y * size;
      for (let x = 0; x < size; x++) {
        const i = row + x;
        if (!land[i] || paved[i] || layerMap[i] !== 7) continue;
        landCells++;
        if (lawnClasses.has(g.cls[gy + Math.min(g.w - 1, Math.floor((x / size) * g.w))])) { layerMap[i] = LAWN; greened++; }
      }
    }
    console.log(`[Terrain Materials] Commercial, retail and industrial land: ${concreteLand.length} area(s), ${greened} of ${landCells} concrete cell(s) turned to lawn where the satellite shows grass or trees (${landCells ? Math.round((100 * greened) / landCells) : 0} %).`);
  } else if (concreteLand.length) console.log(`[Terrain Materials] Commercial, retail and industrial land: ${concreteLand.length} area(s) left concrete (no satellite ground classes to find their lawns).`);

  // 1d. Parking bays (world-space corner rings): their aisle's surface where
  // the ground under them is still grass or bare (a lot OSM mapped only by
  // its aisles; a mapped lot is painted already, gravel lots stay gravel)
  if (parkingBays.length) {
    const toLayer = (v) => (v / worldSize + 0.5) * size;
    const soft = new Set([0, 1, 7, 8, LAWN]);   // (7: the generic concrete of commercial land)
    for (const { corners, surface } of parkingBays) {
      const mat = bayMaterial(surface);
      const ring = corners.map(([x, y]) => ({ px: toLayer(x), py: toLayer(y) }));
      const tmp = [];
      let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
      for (const p of ring) { x0 = Math.min(x0, p.px); x1 = Math.max(x1, p.px); y0 = Math.min(y0, p.py); y1 = Math.max(y1, p.py); }
      for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(size - 1, Math.ceil(y1)); y++) {
        for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(size - 1, Math.ceil(x1)); x++) {
          if (soft.has(layerMap[y * size + x]) && inPxRing(x, y, ring)) tmp.push(y * size + x);
        }
      }
      for (const i of tmp) layerMap[i] = mat;
    }
  }

  // 2. Paint water area bodies (overrides land-use fills).
  for (const feature of osmFeatures) {
    if (feature.type === 'road' || !feature.geometry?.length) continue;
    const t = feature.tags || {};
    const isWaterArea =
      t.natural === 'water' || t.natural === 'wetland' ||
      t.water ||
      t.landuse === 'reservoir' || t.landuse === 'basin' ||
      t.leisure === 'swimming_pool' ||
      ['riverbank', 'dock', 'boatyard', 'dam'].includes(t.waterway);
    if (!isWaterArea) continue;
    const ring = feature.geometry.map(pt => toPx(pt.lat, pt.lng));
    rasterizePolygon(layerMap, size, ring, 0);
  }

  // 3. Paint linear waterways.
  // 3a. Cliff lines: bare rock on the face, which lies on the line's right (OSM convention): wherever the ground
  // there is steeper than 45 degrees (the export sharpens these cliffs, terrainDetail.js), else a strip
  const hm = terrainData.heightMap;
  for (const feature of osmFeatures) {
    if (feature.type !== 'cliff' || !(feature.geometry?.length > 1)) continue;
    const pts = feature.geometry.map(pt => toPx(pt.lat, pt.lng));
    const reach = Math.max(2, 25 / metersPerPixel), back = Math.max(1, 2 / metersPerPixel);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p.px); y0 = Math.min(y0, p.py); x1 = Math.max(x1, p.px); y1 = Math.max(y1, p.py); }
    for (let y = Math.max(1, Math.floor(y0 - reach)); y <= Math.min(size - 2, Math.ceil(y1 + reach)); y++) {
      for (let x = Math.max(1, Math.floor(x0 - reach)); x <= Math.min(size - 2, Math.ceil(x1 + reach)); x++) {
        let best = Infinity, side = 0;
        for (let i = 0; i < pts.length - 1; i++) {
          const ax = pts[i].px, ay = pts[i].py, dx = pts[i + 1].px - ax, dy = pts[i + 1].py - ay, l2 = dx * dx + dy * dy;
          if (l2 < 1e-9) continue;
          const t = Math.min(1, Math.max(0, ((x + 0.5 - ax) * dx + (y + 0.5 - ay) * dy) / l2));
          const ex = ax + dx * t - x - 0.5, ey = ay + dy * t - y - 0.5, d = fastHypot(ex, ey);
          if (d < best) { best = d; side = (-(x + 0.5 - ax - dx * t) * dy + (y + 0.5 - ay - dy * t) * dx) / Math.sqrt(l2); }
        }
        // side > 0: right of travel in image space (y down)
        if (best > reach || side < -back) continue;
        const k = y * size + x;
        let steep = side < 4 / metersPerPixel;   // without heights: a 4 m strip
        if (hm?.length === size * size) {
          const gx = (hm[k + 1] - hm[k - 1]) / (2 * metersPerPixel), gy = (hm[k + size] - hm[k - size]) / (2 * metersPerPixel);
          steep = fastHypot(gx, gy) > 1;
        }
        if (steep) layerMap[k] = 4;
      }
    }
  }

  // 3b. Any steep natural ground as rock (mapped as a cliff or not): over
  // ~45° a grass or dirt material is smeared down the face in streaks, and
  // it is rock that's there. Natural ground only (default, grass, dirt,
  // dirt-grass, lawn); the edge dithered between 42° and 48°.
  if (hm?.length === size * size) {
    const NATURAL = new Set([0, 1, 2, 8, 9]);
    // (by the land cover: never on a wooded face, steeper on grass, worldCover.js steepRockFrom)
    const cover = lc?.grid && lc.grid.length === lc.n * lc.n ? lc : null;
    let steepPx = 0;
    for (let y = 1; y < size - 1; y++) {
      const gy = cover ? Math.min(cover.n - 1, Math.floor(((size - 1 - y) / size) * cover.n)) * cover.n : 0;
      for (let x = 1; x < size - 1; x++) {
        const k = y * size + x;
        if (!NATURAL.has(layerMap[k])) continue;
        const gx = (hm[k + 1] - hm[k - 1]) / (2 * metersPerPixel), gy2 = (hm[k + size] - hm[k - size]) / (2 * metersPerPixel);
        const g2 = gx * gx + gy2 * gy2;
        if (g2 < 0.81) continue;   // under 42°
        const from = cover ? steepRockFrom(cover.grid[gy + Math.min(cover.n - 1, Math.floor((x / size) * cover.n))]) : 0.9;
        if (from === Infinity) continue;
        let n = (x * 374761393 + y * 668265263) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177);
        const t = from * (1 + 0.233 * (((n ^ (n >>> 16)) >>> 0) / 4294967296));
        if (g2 >= t * t) { layerMap[k] = 4; steepPx++; }
      }
    }
    if (steepPx) console.log(`[OSM Materials] Steep ground (over ~45°) as rock: ${(steepPx / (size * size) * 100).toFixed(1)}% of the terrain.`);
  }

  for (const feature of osmFeatures) {
    if (!feature.geometry?.length || feature.type !== 'water') continue;
    const t = feature.tags || {};
    const wStyle = WATERWAY_STYLE[t.waterway];
    if (!wStyle) continue;
    const halfPx = Math.max(1, wStyle.halfWidthM / metersPerPixel);
    const pts = feature.geometry.map(pt => toPx(pt.lat, pt.lng));
    for (let i = 0; i < pts.length - 1; i++) {
      rasterizeSegment(layerMap, size, pts[i].px, pts[i].py, pts[i + 1].px, pts[i + 1].py, halfPx, 0);
    }
  }

  return layerMap;
}

// Grass grows (GroundCover) on these materials: Grass, Dirt, DirtGrass.
const GRASS_GROWING = new Set([1, 2, 8]);
// Bare gravel this far past a road's paved edge (its sidewalk, if any): the
// road's edge blend and grass billboards leaning in stay off the road.
const ROAD_VERGE_M = 2.0;
// ...and past a railway's ballast (its ditch, a cess path beside the track)
const RAIL_VERGE_M = 1.0;

/**
 * Paint every ground-level road's footprint over the layer map: asphalt (or
 * its style's surface) on the carriageway, concrete under its sidewalks (the
 * raised sidewalk meshes, beamngSidewalks.js), and a bare verge past them
 * where the ground would grow grass. In three passes over all roads, so no
 * road's verge or sidewalk covers another's carriageway.
 */
/**
 * Where the ground is permanent snow, for the roads over it: (x, y) in level metres -> true, or null when the map has
 * none (most maps: nothing is built). The rule the material layer and the base texture are painted by: the smallest
 * mapped area round the place decides (a glacier is snow, any other area with a ground of its own is not), and where
 * no area is mapped the land cover's snow edge does (worldCover.js snowShareAt). Roads asked the land cover alone at
 * first and got snow laid over them across mapped scree, on ground that is rock (Kaunertal, 2026-12-15).
 */
export function buildSnowGround(terrainData, worldSize, { permanentOnly = false } = {}) {
  // (Winter Wonderland, winterWonderland.js: snow everywhere. permanentOnly: the land cover's and the glaciers' alone,
  // for what belongs to the high mountains only, the snow stakes.)
  if (!permanentOnly && isWinter(terrainData)) return () => true;
  const lc = hasLandCoverSnow(terrainData?.landCover) ? terrainData.landCover : null;
  const { width: size, bounds, osmFeatures = [] } = terrainData || {};
  const areas = [];
  let glaciers = 0;
  for (const f of osmFeatures) {
    if (f.type === 'road' || f.type === 'cliff' || !(f.geometry?.length >= 3)) continue;
    const m = areaMatIndex(f);
    if (m < 0) continue;
    if (m === SNOW_MAT) glaciers++;
    areas.push({ f, snow: m === SNOW_MAT });
  }
  if (!lc && !glaciers) return null;
  const toXY = (pt) => { const q = geoToTerrainPx(pt.lat, pt.lng, bounds, size); return [(q.px / size - 0.5) * worldSize, (q.py / size - 0.5) * worldSize]; };
  const polys = areas.map(({ f, snow }) => {
    const ring = f.geometry.map(toXY);
    let a = 0; let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
      if (ring[i][0] < x0) x0 = ring[i][0]; if (ring[i][0] > x1) x1 = ring[i][0]; if (ring[i][1] < y0) y0 = ring[i][1]; if (ring[i][1] > y1) y1 = ring[i][1];
    }
    return { ring, snow, area: Math.abs(a), x0, x1, y0, y1 };
  }).sort((p, q) => p.area - q.area);
  const inside = (ring, x, y) => {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      if ((ring[i][1] > y) !== (ring[j][1] > y) && x < ((ring[j][0] - ring[i][0]) * (y - ring[i][1])) / (ring[j][1] - ring[i][1]) + ring[i][0]) c = !c;
    }
    return c;
  };
  return (x, y) => {
    for (const p of polys) if (x >= p.x0 && x <= p.x1 && y >= p.y0 && y <= p.y1 && inside(p.ring, x, y)) return p.snow;
    return !!lc && snowShareAt(lc.grid, lc.n, (0.5 - y / worldSize) * lc.n, (x / worldSize + 0.5) * lc.n) >= SNOW_SHARE_MIN;
  };
}

// The ground under a road by its surface where it says one, else its class's: an unpaved road sat on asphalt (its
// colour under the half-transparent decal, and the tyres' feel). 1 Grass, 2 Dirt, 3 Sand, 5 asphalt, 6 Gravel,
// 7 Concrete, 9 Lawn (coverage level, 2026-11-24).
export function roadGroundMat(tags = {}, classMat = 5) {
  // (a road of ice or packed snow: surface=ice / snow, ice_road=yes, winter_road=yes)
  const winter = winterSurface(tags);
  if (winter) return winter === 'ice' ? ICE_MAT : SNOW_PACKED_MAT;
  const s = String(tags.surface ?? '').trim().toLowerCase();
  if (!s) return classMat;
  // (Lawn, not Grass: on Grass the long field grass grew over the track and hid it; a grass track is a mown strip)
  if (s === 'grass' || s === 'grass_paver') return LAWN;
  if (s === 'sand') return 3;
  if (s === 'gravel' || s === 'fine_gravel' || s === 'compacted' || s === 'pebblestone') return 6;
  if (['dirt', 'earth', 'ground', 'mud', 'unpaved', 'woodchips', 'clay'].includes(s)) return 2;
  if (['concrete', 'concrete:plates', 'concrete:lanes', 'paving_stones', 'sett', 'cobblestone', 'unhewn_cobblestone', 'bricks'].includes(s)) return 7;
  if (s === 'asphalt' || s === 'paved' || s === 'chipseal') return 5;
  return classMat;
}

// Breakwaters and groynes on rock: an area's outline filled, a line's width painted along it (width=, else 8 m for a
// breakwater, 3 m for a groyne, as the export stands them up). They grew grass (coverage level, 2026-11-24).
const MOLE_WIDTH_M = { breakwater: 8, groyne: 3 };
const ROCK = 4;

function paintMoles(layerMap, terrainData, worldSize) {
  const { width: size, bounds, osmFeatures = [] } = terrainData;
  const mpp = worldSize / size;
  const toPx = (lat, lng) => geoToTerrainPx(lat, lng, bounds, size);
  for (const f of osmFeatures) {
    const mm = f?.tags?.man_made;
    if ((mm !== 'breakwater' && mm !== 'groyne') || !(f.geometry?.length >= 2)) continue;
    const pts = f.geometry.map((p) => toPx(p.lat, p.lng));
    if (f.type === 'breakwater') {
      const w = Number.parseFloat(f.tags.width);
      const halfPx = Math.max(1, ((Number.isFinite(w) && w > 0.5 && w < 60 ? w : MOLE_WIDTH_M[mm]) / 2) / mpp);
      for (let i = 0; i + 1 < pts.length; i++) rasterizeSegment(layerMap, size, pts[i].px, pts[i].py, pts[i + 1].px, pts[i + 1].py, halfPx, ROCK);
    } else if (pts.length >= 3) rasterizePolygon(layerMap, size, pts, ROCK);
  }
}

export function paintRoadFootprints(layerMap, terrainData, worldSize) {
  const { width: size, bounds, osmFeatures = [] } = terrainData;
  const metersPerPixel = worldSize / size;
  const toPx = (lat, lng) => geoToTerrainPx(lat, lng, bounds, size);
  const isUrbanRoad = buildUrbanRoadClassifier(osmFeatures);
  // (roads where the export builds them: placed ways moved off their mapped line, transitions joined to their
  // neighbours (placedRoads.js). On the mapped line the asphalt ran half off the drawn road and the grass, and its
  // foliage, grew over the other half (thecoachtoma, Discord 2026-11-27))
  const placedFeatures = placeRoadFeatures(osmFeatures, {
    leftHand: !!terrainData.roadRules?.leftHandTraffic,
    crossSectionOf: (f) => estimateRoadCrossSection(f.tags || {}, f.tags?.highway, isOneWayRoad(f.tags || {}), { urban: isUrbanRoad(f) }),
  });
  const roads = [];
  const squares = [];
  // Tunnel roads in the open air (terrainData.openTunnelRoads, from the
  // export's tunnels): a tunnel way's first metres in the portal's cutting,
  // before the bore begins, and a tunnel way left on the ground. Skipped
  // with the tunnels, they stayed grass, and the ground cover grew through
  // the road in every approach cutting (seen in game).
  const open = terrainData.openTunnelRoads || {};
  const onGroundIds = new Set(open.groundIds || []);
  const toLayer = (v) => (v / worldSize + 0.5) * size;
  for (const run of open.runs || []) {
    const style = ROAD_STYLE[run.highway];
    if (!style || !(run.pts?.length >= 2)) continue;
    roads.push({ style, halfWidthM: Math.max(style.halfWidthM, run.halfM || 0), sidewalkM: 0, pts: run.pts.map(([x, y]) => ({ px: toLayer(x), py: toLayer(y) })) });
  }
  // (a pedestrian area drawn as its own outline, area:highway=pedestrian: paved as a square, plazas.js; it fell to the
  // ground's grass and the grass grew up through the paving)
  for (const feature of osmFeatures) {
    if (feature.tags?.['area:highway'] !== 'pedestrian' || !(feature.geometry?.length >= 3)) continue;
    if (getEffectiveRoadLayer(feature.tags) !== 0) continue;
    squares.push({ mat: roadGroundMat(feature.tags, ROAD_STYLE.pedestrian.mat), ring: feature.geometry.map((pt) => toPx(pt.lat, pt.lng)) });
  }
  let movedRoads = 0; let asphaltPaths = 0;
  for (let fi = 0; fi < placedFeatures.length; fi++) {
    const feature = placedFeatures[fi];
    if (feature.type !== 'road' || !feature.geometry?.length) continue;
    const tags = feature.tags || {};
    const highway = tags.highway;
    const style = ROAD_STYLE[highway];
    if (!style) continue;
    // a square (area=yes): its whole outline paved, not a street's width
    // stroked round its edge
    if (tags.area === 'yes') {
      if (feature.geometry.length >= 3 && getEffectiveRoadLayer(tags) === 0) squares.push({ mat: roadGroundMat(tags, style.mat), ring: feature.geometry.map((pt) => toPx(pt.lat, pt.lng)) });
      continue;
    }
    // Bridges and tunnels are not on the ground: no asphalt in the river
    // under a bridge or across the hill over a tunnel.
    // (a tunnel road the export left on the ground is a road on the ground)
    const layer = getEffectiveRoadLayer(tags);
    if ((layer >= 1 || layer <= -1) && !onGroundIds.has(feature.id)) continue;
    // Asphalt covers at least the whole carriageway the export paves
    // (parking lanes / shoulders included), so the tyres feel asphalt
    // wherever the decal shows it.
    let halfWidthM = style.halfWidthM;
    let sidewalkM = 0;
    if (highway === 'steps') halfWidthM = Math.max(halfWidthM, stepWidth(tags) / 2 + 0.3);
    if (style.mat === 5) {
      const urban = isUrbanRoad(feature);
      const { carriagewayHalfWidth } = estimateRoadCrossSection(tags, highway, isOneWayRoad(tags), { urban });
      if (Number.isFinite(carriagewayHalfWidth)) halfWidthM = Math.max(halfWidthM, carriagewayHalfWidth);
      // (a transition: as wide as the wider neighbour it joins)
      if (Array.isArray(feature.builtHalfWidth)) halfWidthM = Math.max(halfWidthM, ...feature.builtHalfWidth);
      const sides = sidewalkSides({ tags, highway, urban });
      sidewalkM = Math.max(sides.left, sides.right);
      if (sidewalkM <= CURB_ONLY_M) sidewalkM = 0;
    }
    if (feature !== osmFeatures[fi]) movedRoads++;
    if (style.asphaltPath) { const w = Number.parseFloat(tags.width); if (Number.isFinite(w) && w >= 1 && w <= 8) halfWidthM = w / 2; if (roadGroundMat(tags, 5) === 5) asphaltPaths++; }
    roads.push({ style: { ...style, mat: roadGroundMat(tags, style.asphaltPath ? 5 : style.mat) }, halfWidthM, sidewalkM, pts: feature.geometry.map((pt) => toPx(pt.lat, pt.lng)) });
  }
  console.log(`[Terrain Materials] Cycle paths: ${asphaltPaths} with asphalt painted under them at their width (untagged, or surface=asphalt / paved); the rest in their own surface=*.`);
  console.log(`[Terrain Materials] Road ground: ${movedRoads} road(s) painted where the export builds them (placement tags: moved off the mapped line, transitions joined to their neighbours); the rest on their mapped line.`);
  // A road through permanent snow (buildSnowGround: where the ground's Snow is painted) is packed
  // snow there, whatever it is paved with: segment by segment, so the grip changes where the snow begins. Paths and
  // steps too. A road of ice by its tags stays ice.
  const lcSnow = buildSnowGround(terrainData, worldSize);
  let snowSegs = 0; let snowRoads = 0;
  const inSnow = (a, b) => lcSnow((((a.px + b.px) / 2) / size - 0.5) * worldSize, (((a.py + b.py) / 2) / size - 0.5) * worldSize);
  const paint = (road, halfM, mat, onlyOver = null, surface = false) => {
    const halfPx = Math.max(1, halfM / metersPerPixel);
    const { pts } = road;
    let any = false;
    for (let i = 0; i < pts.length - 1; i++) {
      const snowy = surface && lcSnow && mat !== ICE_MAT && mat !== SNOW_PACKED_MAT && inSnow(pts[i], pts[i + 1]);
      if (snowy) { snowSegs++; any = true; }
      rasterizeSegment(layerMap, size, pts[i].px, pts[i].py, pts[i + 1].px, pts[i + 1].py, halfPx, snowy ? SNOW_PACKED_MAT : mat, onlyOver);
    }
    if (any) snowRoads++;
  };
  for (const sq of squares) rasterizePolygon(layerMap, size, sq.ring, sq.mat);
  // railways on the ground (services/railways.js): gravel under the track bed
  // and its ditches, so no grass grows up through the ballast; the roads
  // crossing them are painted over it (a tram in its street: the street's)
  const underground = undergroundRailIds(osmFeatures, bounds);
  for (const feature of osmFeatures) {
    if (feature.type !== 'railway' || !(feature.geometry?.length >= 2) || underground.has(feature.id)) continue;
    const kind = railKindOf(feature.tags);
    if (!kind || kind === 'tram' || kind === 'monorail') continue;
    const layer = getEffectiveRoadLayer(feature.tags || {});
    if (layer >= 1 || layer <= -1) continue;
    paint({ pts: feature.geometry.map((pt) => toPx(pt.lat, pt.lng)) }, railHalfWidth(feature.tags) + RAIL_VERGE_M, 6);
  }
  for (const road of roads) paint(road, road.halfWidthM + road.sidewalkM + ROAD_VERGE_M, 6, GRASS_GROWING);
  for (const road of roads) if (road.sidewalkM > 0) paint(road, road.halfWidthM + road.sidewalkM, 7);
  for (const road of roads) paint(road, road.halfWidthM, road.style.mat, null, true);
  const winterRoads = roads.filter((r) => r.style.mat === ICE_MAT || r.style.mat === SNOW_PACKED_MAT);
  console.log(`[Terrain Materials] Winter roads: ${winterRoads.filter((r) => r.style.mat === ICE_MAT).length} of ice and ${winterRoads.filter((r) => r.style.mat === SNOW_PACKED_MAT).length} of packed snow by their tags (surface=ice / snow, ice_road, winter_road); ${lcSnow ? `${snowRoads} road(s) on packed snow over ${snowSegs} segment(s) inside the permanent snow` : 'no permanent snow in the land cover and no mapped glacier here, none packed snow from them'}. Ground models ICE and SNOW_PACKED.`);
}

// ── Image-based layer map builder ──────────────────────────────────────────

/**
 * Map an RGB pixel color from the segmented satellite image to a material index.
 * Uses HSV color space to classify terrain cover types.
 */
function colorToMaterialIndex(r, g, b) {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const s = max === 0 ? 0 : delta / max; // HSV saturation

  let h = 0;
  if (delta > 0) {
    if (max === rn)      h = ((gn - bn) / delta % 6) * 60;
    else if (max === gn) h = ((bn - rn) / delta + 2) * 60;
    else                 h = ((rn - gn) / delta + 4) * 60;
    if (h < 0) h += 360;
  }

  // Very dark → asphalt / roads
  if (max < 0.25) return 5;

  // Blue / cyan → water (DefaultMaterial, index 0)
  if (h >= 170 && h <= 265 && s > 0.25) return 0;

  // Green → grass / vegetation
  if (h >= 60 && h <= 160 && s > 0.12) return 1;

  // Yellow-green with moderate saturation → grass
  if (h >= 40 && h < 60 && s > 0.1 && max > 0.35) return 1;

  // Sandy yellow / beige (high value, moderate saturation)
  if (h >= 30 && h < 60 && s > 0.15 && max > 0.55) return 3;

  // Brown / earthy → dirt
  if (h >= 15 && h < 45 && s > 0.15) return 2;

  // Reddish tones (rooftops, urban) → concrete
  if ((h < 20 || h > 340) && s > 0.2) return 7;

  // Desaturated grays
  if (s < 0.1) {
    if (max < 0.4) return 4; // dark gray → rock
    if (max < 0.72) return 7; // medium gray → concrete
    return 1; // light gray → grass / default
  }

  return 1; // fallback: grass
}

/**
 * Build a terrain-space layer map by inferring material indices from the
 * colors in a segmented satellite image canvas.
 *
 * The canvas origin is NW (top-left); the layer map origin is SW (bottom-left)
 * so Y must be flipped during sampling.
 *
 * @param {HTMLCanvasElement} canvas - segmented (hybrid) image at any resolution
 * @param {number} terrainSize - square side length of the target layer map
 * @returns {Uint8Array} layer map (row-major, SW origin)
 */
function buildLayerMapFromImage(canvas, terrainSize) {
  // Draw canvas into an offscreen canvas at terrain resolution, flipping Y so
  // (0,0) becomes SW instead of NW.
  const offscreen = document.createElement('canvas');
  offscreen.width  = terrainSize;
  offscreen.height = terrainSize;
  const ctx = offscreen.getContext('2d');
  ctx.translate(0, terrainSize);
  ctx.scale(1, -1);
  ctx.drawImage(canvas, 0, 0, terrainSize, terrainSize);

  const { data } = ctx.getImageData(0, 0, terrainSize, terrainSize);
  const layerMap = new Uint8Array(terrainSize * terrainSize);
  for (let i = 0; i < terrainSize * terrainSize; i++) {
    layerMap[i] = colorToMaterialIndex(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
  }
  return layerMap;
}

// ── Shared base texture generation (neutral AO / normal / roughness) ───────
// These are generated at baseSize to match the TerrainMaterialTextureSet.
// Only 6 textures total regardless of how many materials are used.

// ── Solid-colour PNG without a canvas ──────────────────────────────────────
// The shared base slots must match the texture set's baseTexSize (up to 8192),
// but they are one flat colour: drawing them on a canvas held a 256 MB RGBA
// buffer each for a PNG of a few hundred KB. Rows are streamed through
// CompressionStream instead; without it, fall back to a canvas.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes, crc = 0xffffffff) {
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return crc;
}

function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, (crc32(out.subarray(4, 8 + data.length)) ^ 0xffffffff) >>> 0);
  return out;
}

export async function solidColorPngBlob(size, [r, g, b]) {
  if (typeof CompressionStream === 'undefined') return null;
  const rowLength = 1 + size * 3;                  // filter byte 0 + RGB
  const rowsPerChunk = Math.max(1, Math.min(size, Math.floor((1 << 20) / rowLength)));
  const chunk = new Uint8Array(rowLength * rowsPerChunk);
  for (let y = 0; y < rowsPerChunk; y++) {
    for (let i = y * rowLength + 1; i < (y + 1) * rowLength; i += 3) {
      chunk[i] = r; chunk[i + 1] = g; chunk[i + 2] = b;
    }
  }
  const zlib = new CompressionStream('deflate');
  const compressed = new Response(zlib.readable).arrayBuffer();
  const writer = zlib.writable.getWriter();
  // Every row is identical, so the one chunk buffer can be queued repeatedly.
  for (let y = 0; y < size; y += rowsPerChunk) {
    await writer.ready;
    const rows = Math.min(rowsPerChunk, size - y);
    writer.write(rows === rowsPerChunk ? chunk : chunk.subarray(0, rows * rowLength));
  }
  await writer.close();
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, size);
  view.setUint32(4, size);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 2;   // colour type RGB
  return new Blob([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', new Uint8Array(await compressed)),
    pngChunk('IEND', new Uint8Array(0)),
  ], { type: 'image/png' });
}

export async function makeAoBlob(size = 256) {
  const solid = await solidColorPngBlob(size, [255, 255, 255]);
  if (solid) return solid;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  canvas.getContext('2d').fillStyle = '#ffffff';
  canvas.getContext('2d').fillRect(0, 0, size, size);
  return new Promise(res => canvas.toBlob(res, 'image/png'));
}

export async function makeNormalBlob(bumpiness = 0, size = 256) {
  if (bumpiness === 0) {
    const solid = await solidColorPngBlob(size, [128, 128, 255]);
    if (solid) return solid;
  }
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  if (bumpiness === 0) {
    // Flat normal map (R=128, G=128, B=255) — no bumpiness.
    for (let i = 0; i < size * size; i++) {
      d[i * 4] = 128; d[i * 4 + 1] = 128; d[i * 4 + 2] = 255; d[i * 4 + 3] = 255;
    }
  } else {
    const raw = new Float32Array(size * size);
    for (let i = 0; i < raw.length; i++) raw[i] = Math.random();
    const blurred = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size, xp = (x + 1) % size;
        const ym = ((y - 1 + size) % size) * size, yp = ((y + 1) % size) * size;
        const row = y * size;
        blurred[row + x] = (
          raw[ym + xm] + raw[ym + x] + raw[ym + xp] +
          raw[row + xm] + raw[row + x] + raw[row + xp] +
          raw[yp + xm] + raw[yp + x] + raw[yp + xp]
        ) / 9;
      }
    }
    const scale = bumpiness * 4;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size, xp = (x + 1) % size;
        const ym = ((y - 1 + size) % size) * size, yp = ((y + 1) % size) * size;
        const row = y * size;
        const gx = (blurred[row + xp] - blurred[row + xm]) * scale;
        const gy = (blurred[yp + x] - blurred[ym + x]) * scale;
        const gz = 1;
        const len = Math.sqrt(gx * gx + gy * gy + gz * gz);
        const i = row + x;
        d[i * 4]     = Math.round((gx / len * 0.5 + 0.5) * 255);
        d[i * 4 + 1] = Math.round((gy / len * 0.5 + 0.5) * 255);
        d[i * 4 + 2] = Math.round((gz / len * 0.5 + 0.5) * 255);
        d[i * 4 + 3] = 255;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  return new Promise(res => canvas.toBlob(res, 'image/png'));
}

export async function makeRoughnessBlob(roughness = 180, variance = 0, size = 256) {
  if (variance === 0) {
    const v = Math.max(0, Math.min(255, Math.round(roughness)));
    const solid = await solidColorPngBlob(size, [v, v, v]);
    if (solid) return solid;
  }
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(0, Math.min(255, roughness + (Math.random() - 0.5) * variance * 2));
    d[i * 4] = v; d[i * 4 + 1] = v; d[i * 4 + 2] = v; d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return new Promise(res => canvas.toBlob(res, 'image/png'));
}

function cloneMaterialTemplate(template) {
  return structuredClone(template);
}

// ── Main export ────────────────────────────────────────────────────────────

/**
 * Build BeamNG terrain materials.
 *
 * @param {object} terrainData  — { width, bounds, osmFeatures }
 * @param {number} worldSize    — terrain width in metres
 * @param {string} exportLevelName — generated BeamNG level folder name
 * @param {object} biome          — BeamNG biome profile
 * @param {number} [satelliteTexSize] — base texture pixel size (defaults to terrainData.width)
 * @param {object} [options]
 * @param {'osm'|'image'} [options.pbrSource='osm'] — layer map source
 * @param {HTMLCanvasElement|null} [options.imageCanvas=null] — segmented image for 'image' mode
 * @returns {Promise<{
 *   layerMap: Uint8Array,
 *   materialNames: string[],
 *   materialDefs: object,
 *   textureFiles: Array<{path:string, blob:Blob}>,
 *   textureSetName: string,
 * }>}
 */
export async function buildTerrainMaterials(terrainData, worldSize, exportLevelName, biome, satelliteTexSize, options = {}) {
  const { pbrSource = 'osm', imageCanvas = null, vegetationMask = null, groundClasses = null, parkingBays = [] } = options;
  // desert looks: a yard is gravel or dry grass unless the satellite says lawn
  const dryLook = ['johnson_valley', 'utah'].includes(String(biome?.levelName || '').toLowerCase());
  const { width: size } = terrainData;
  const baseSize = satelliteTexSize ?? size;
  // PBR *BaseTexSize fields are measured in TERRAIN GRID SQUARES (= base
  // texture texels), not world meters, even though the material editor labels
  // them "size in meters". Every official level with squareSize ≠ 1 sets them
  // to the .ter grid size, and its base texture covers the map exactly once:
  //   automation_test_track  squareSize 0.5   grid 4096  world 2048 m  → 4096
  //   johnson_valley         squareSize 0.75  grid 4096  world 3069 m  → 4096
  //   hirochi_raceway        squareSize 0.75  grid 2048  world 1535 m  → 2048
  //   derby                  squareSize 0.3   grid 2048  world  614 m  → 2048
  // Writing world meters here tiles the base texture by 1/squareSize per axis:
  // at 0.5 m/px an 8192 grid got 4096, so the satellite repeated 2×2 in game
  // ("4 copies of it tiling in the main area"). The legacy v0 `diffuseSize`
  // field is the odd one out — that one really is world meters (confirmed
  // in-game on the PBR-off path), so it keeps `baseWorldSize` below.
  // The texture itself may be finer than the grid (baseTextureSize.js;
  // west_coast_usa: 2048 grid, 4096 base texture, spans 2048), so the span is
  // the grid size, not the texture size.
  const baseTexSpan = size;
  const baseWorldSize = Number.isFinite(worldSize) && worldSize > 0 ? worldSize : baseSize;
  const levelName = exportLevelName;

  // ── Build layer map ────────────────────────────────────────────────────────
  let layerMap;
  if (pbrSource === 'image' && imageCanvas) {
    layerMap = buildLayerMapFromImage(imageCanvas, size);
  } else {
    layerMap = buildOSMLayerMap(terrainData, worldSize, vegetationMask, { groundClasses, dryLook, parkingBays });
  }
  // roads over either: the satellite-classified map draws none of its own
  paintRoadFootprints(layerMap, terrainData, worldSize);
  paintMoles(layerMap, terrainData, worldSize);
  // Winter Wonderland (winterWonderland.js): the whole map under snow. Every ground Snow (ground model SNOW; no grass
  // grows on it), the paved ground packed snow (SNOW_PACKED: roads, sidewalks, squares), and what is too steep to hold
  // snow, over 50 degrees, rock, as on a mountain's permanent snow. Roads of snow or ice by their tags keep theirs.
  if (isWinter(terrainData)) {
    const hm = terrainData.heightMap?.length === size * size ? terrainData.heightMap : null;
    const mpp = Number.isFinite(worldSize) && worldSize > 0 ? worldSize / size : 1;
    let snow = 0; let packed = 0; let steep = 0; let kept = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0, k = y * size; x < size; x++, k++) {
        const m = layerMap[k];
        if (m === SNOW_MAT || m === SNOW_PACKED_MAT || m === ICE_MAT) { kept++; continue; }
        if (m === 5 || m === 7) { layerMap[k] = SNOW_PACKED_MAT; packed++; continue; }
        if (hm && x > 0 && y > 0 && x < size - 1 && y < size - 1) {
          const gx = (hm[k + 1] - hm[k - 1]) / (2 * mpp); const gz = (hm[k + size] - hm[k - size]) / (2 * mpp);
          if (gx * gx + gz * gz > SNOW_MAX_GRADIENT2) { layerMap[k] = 4; steep++; continue; }
        }
        layerMap[k] = SNOW_MAT; snow++;
      }
    }
    const pct = (v) => ((v / (size * size)) * 100).toFixed(1);
    console.log(`[OSM Materials] Winter Wonderland: ${pct(snow)}% of the terrain painted Snow (ground model SNOW), ${pct(packed)}% packed snow (paved ground: roads, sidewalks, squares), ${pct(steep)}% left rock (over 50 degrees, too steep to hold snow), ${pct(kept)}% snow or ice already (mapped glaciers, the land cover's snow, roads of snow or ice by their tags).`);
  }

  // ── Material definitions ───────────────────────────────────────────────────
  const DETAIL_SIZE = 1024;
  const textureFiles = [];
  const materialDefs = {};
  const referenceMaterials = resolveReferenceMaterialsForBiome(biome);

  // TerrainMaterialTextureSet: switches BeamNG to PBR mode. baseTexSize must
  // match the pixel dimensions of the base-slot textures we generate below.
  const textureSetName = `${levelName}TerrainMaterialTextureSet`;
  materialDefs[textureSetName] = {
    name: textureSetName,
    class: 'TerrainMaterialTextureSet',
    persistentId: crypto.randomUUID(),
    baseTexSize:   [baseSize, baseSize],
    detailTexSize: [DETAIL_SIZE, DETAIL_SIZE],
    macroTexSize:  [DETAIL_SIZE, DETAIL_SIZE],
  };

  const satellitePath = `/levels/${levelName}/art/terrains/terrain.png`;
  const p = (f) => `/levels/${levelName}/art/terrains/${f}`;

  // Shared neutral base textures (AO = white, normal = flat, roughness = neutral).
  // Generated at baseSize to match TextureSet.baseTexSize. Only one set shared
  // by all materials, so memory cost is 3 canvases instead of 3×N.
  const sharedAo = await makeAoBlob(baseSize);
  const sharedNm = await makeNormalBlob(0, baseSize);
  const sharedR  = await makeRoughnessBlob(180, 0, baseSize);
  const [sharedAoSm, sharedNmSm, sharedRSm] = await Promise.all([
    makeAoBlob(DETAIL_SIZE),
    makeNormalBlob(0, DETAIL_SIZE),
    makeRoughnessBlob(180, 0, DETAIL_SIZE),
  ]);
  textureFiles.push(
    { path: 'shared_ao.png',    blob: sharedAo },
    { path: 'shared_nm.png',    blob: sharedNm },
    { path: 'shared_r.png',     blob: sharedR },
    { path: 'shared_ao_sm.png', blob: sharedAoSm },
    { path: 'shared_nm_sm.png', blob: sharedNmSm },
    { path: 'shared_r_sm.png',  blob: sharedRSm },
  );

  // Helper: neutral slot fields used by DefaultMaterial and as fallbacks.
  function neutralSlots() {
    return {
      baseColorDetailTex:      p('shared_r_sm.png'), baseColorDetailStrength: [0, 0],
      baseColorMacroTex:       p('shared_r_sm.png'), baseColorMacroStrength:  [0, 0],
      normalBaseTex:           p('shared_nm.png'),   normalBaseTexSize:        baseTexSpan,
      normalDetailTex:         p('shared_nm_sm.png'), normalDetailStrength:    [0, 0],
      normalMacroTex:          p('shared_nm_sm.png'), normalMacroStrength:     [0, 0],
      roughnessBaseTex:        p('shared_r.png'),    roughnessBaseTexSize:     baseTexSpan,
      roughnessDetailTex:      p('shared_r_sm.png'), roughnessDetailStrength: [0, 0],
      roughnessMacroTex:       p('shared_r_sm.png'), roughnessMacroStrength:  [0, 0],
      aoBaseTex:               p('shared_ao.png'),   aoBaseTexSize:            baseTexSpan,
      aoDetailTex:             p('shared_ao_sm.png'),
      aoMacroTex:              p('shared_ao_sm.png'),
      heightBaseTex:           p('shared_r.png'),    heightBaseTexSize:        baseTexSpan,
      heightDetailTex:         p('shared_r_sm.png'),
      heightMacroTex:          p('shared_r_sm.png'),
    };
  }

  // Clone real BeamNG terrain materials and repoint only the base slots to this
  // exported level's terrain base, following the Terrain Material Editor flow.
  let primaryGroundDef = null;
  for (const refMaterial of referenceMaterials) {
    const uuid = crypto.randomUUID();
    const key = `${refMaterial.internalName}-${uuid}`;
    const materialDef = cloneMaterialTemplate(refMaterial.template);
    materialDef.name = key;
    materialDef.persistentId = uuid;
    materialDef.internalName = refMaterial.internalName;
    materialDef.baseColorBaseTex = satellitePath;
    materialDef.baseColorBaseTexSize = baseTexSpan;
    materialDef.diffuseSize = baseWorldSize;
    materialDef.aoBaseTex = p('shared_ao.png');
    materialDef.aoBaseTexSize = baseTexSpan;
    materialDef.normalBaseTex = p('shared_nm.png');
    materialDef.normalBaseTexSize = baseTexSpan;
    materialDef.roughnessBaseTex = p('shared_r.png');
    materialDef.roughnessBaseTexSize = baseTexSpan;
    materialDef.heightBaseTex = p('shared_r.png');
    materialDef.heightBaseTexSize = baseTexSpan;
    materialDefs[key] = materialDef;
    // First reference material is the biome's dominant ground cover (semantic
    // "Grass"); DefaultMaterial inherits its surface below.
    if (!primaryGroundDef) primaryGroundDef = materialDef;
  }

  // DefaultMaterial is the catch-all the OSM painter assigns to terrain it can't
  // classify — including the band hugging every road. It used to ship with
  // neutral detail slots + asphalt physics, so it rendered flat and gave
  // grass-covered land asphalt grip. Inherit the primary ground material's full
  // surface (detail/macro/normal/roughness + groundmodel) so unclassified land
  // blends with the surrounding ground instead of looking flat — the export-side
  // equivalent of the guide's "point the default material at the grass textures"
  // fix. Base slots already match (both repoint to the per-export terrain base),
  // so blending with every other layer is preserved.
  const defaultUuid = crypto.randomUUID();
  const defaultKey  = `DefaultMaterial-${defaultUuid}`;
  materialDefs[defaultKey] = primaryGroundDef
    ? {
        ...cloneMaterialTemplate(primaryGroundDef),
        name: defaultKey,
        persistentId: defaultUuid,
        internalName: 'DefaultMaterial',
      }
    : {
        // No reference materials resolved (degenerate biome) — keep the old
        // satellite-base-only definition rather than crash.
        name: defaultKey,
        class: 'TerrainMaterial',
        persistentId: defaultUuid,
        internalName: 'DefaultMaterial',
        groundmodelName: 'GROUNDMODEL_ASPHALT1',
        baseColorBaseTex: satellitePath,
        baseColorBaseTexSize: baseTexSpan,
        diffuseSize: baseWorldSize,
        ...neutralSlots(),
      };

  return { layerMap, materialNames: MATERIAL_NAMES, materialDefs, textureFiles, textureSetName };
}
