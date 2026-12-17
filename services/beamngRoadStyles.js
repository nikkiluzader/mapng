// Road looks for the level export: the decal materials and templates per road class and surface, paving,
// unpaved looks, which roads get lane lines or a grass edge, how decal pieces merge, and a road's
// navigation data.
// Moved out of exportBeamNGLevel.js unchanged.
import { getEffectiveRoadLayer } from './roadNetwork.js';
import { levelGroundSet, groundStage } from './groundTexturePack.js';
import {
  GIVE_WAY_DRIVABILITY_STEP, inferManualLaneData, inferRoadDrivability, parseMaxspeedMps,
} from './beamngMapNavigation.js';
import { estimateRoadHalfWidth, isOneWayRoad, NON_DRIVEABLE_HIGHWAYS } from './roadWidth.js';
import { fastHypot } from './fastMath.js';
import { exportState } from './beamngExportState.js';

const JUNCTION_MARKING_TRIM_M = 4.0;

// Crossing roads of these classes should NOT cause lane markings to be trimmed
// back — a driveway or footpath meeting a road doesn't interrupt its paint.
const MINOR_CROSSING_HIGHWAYS = new Set([
  'service', 'track', 'footway', 'path', 'cycleway', 'bridleway',
  'steps', 'pedestrian', 'corridor', 'living_street',
]);

// Road surface and paint materials from BeamNG's global decal-road library
// (art_shapes.zip art/shapes/common/decalroads/main.materials.json, loaded at
// startup for every level; textures in content/assets/materials/decalroad.zip).
// Exported levels reference them without shipping any textures. The surfaces
// are the ones official maps and BeamNG.Earth use: West Coast USA's asphalt,
// Johnson Valley's dirt road, the concrete street slabs.
// the engine's common decal-road gutter (art/shapes/common/decalroads)
export const GUTTER_MATERIAL = 'gutter1';

export const GUTTER_WIDTH_M = 0.25;   // (half West Coast USA's 0.5 m: it read too wide on our streets)

export const GLOBAL_DECAL_MATERIALS = {
  invisible: 'road_invisible',
  asphalt: 'road_asphalt_2lane',
  concrete: 'road1_concrete',
  lineWhite: 'm_line_white',
  lineYellowDouble: 'm_line_yellow_double',
  lineYellowSingle: 'm_line_yellow',
  lineYellowDashed: 'm_line_yellow_discontinue',
  lineWhiteDashed: 'm_line_white_discontinue',
  edgeAsphaltGrass: 'm_road_asphalt_edge_grass',
  edgeDirt: 'm_road_edge_dirt',
  edgeDirtGrass: 'm_road_edge_dirt_grass',
  dirtRoad: 'm_dirt_road',
};

// Unpaved roads by their surface (every one was the same dirt: coverage level, 2026-11-24). The game's own decal-road
// materials: the shared dirt set (art/shapes/common/decalroads), gravel as the game lays it (a pale base with its
// sparse-stone overlay on top), mud with its ruts; sand and a mown-grass track as MapNG materials over Jungle Rock
// Island's and the shared grass textures (their definitions live with those levels).
export const UNPAVED_ROAD_MATERIALS = {
  sand: {
    name: 'mapng_road_sand', mapTo: 'mapng_road_sand', class: 'Material', persistentId: 'b1f6c2a4-6e1d-4f7a-9c3b-2a8d5e7f1c01',
    Stages: [{
      ambientOcclusionMap: '/levels/jungle_rock_island/art/road/t_sand_variation_ao.data.png',
      baseColorMap: '/levels/jungle_rock_island/art/road/t_sand_variation_b.color.png',
      normalMap: '/levels/jungle_rock_island/art/road/t_sand_variation_nm.normal.png',
      opacityFactor: 0.6, opacityMap: '/levels/jungle_rock_island/art/road/t_sand_variation_o.data.png',
      roughnessMap: '/levels/jungle_rock_island/art/road/t_sand_variation_r.data.png',
    }, {}, {}, {}],
    annotation: 'SAND', materialTag0: 'RoadAndPath', translucent: true, translucentZWrite: true, version: 1.5,
  },
  grass: {
    name: 'mapng_road_grass', mapTo: 'mapng_road_grass', class: 'Material', persistentId: 'b1f6c2a4-6e1d-4f7a-9c3b-2a8d5e7f1c02',
    Stages: [{
      ambientOcclusionMap: '/assets/materials/decalroad/vegetation/m_mown_grass_variation/t_mown_grass_variation_ao.data.png',
      baseColorFactor: [0.72, 0.675, 0.62, 1],
      baseColorMap: '/assets/materials/decalroad/vegetation/m_mown_grass_variation/t_mown_grass_variation_b.color.png',
      normalMap: '/assets/materials/decalroad/vegetation/m_mown_grass_variation/t_mown_grass_variation_nm.normal.png',
      opacityFactor: 0.6, opacityMap: '/assets/materials/decalroad/vegetation/m_mown_grass_variation/t_mown_grass_variation_o.data.png',
      roughnessMap: '/assets/materials/decalroad/vegetation/m_mown_grass_variation/t_mown_grass_variation_r.data.png',
    }, {}, {}, {}],
    annotation: 'GRASS', castShadows: false, materialTag0: 'RoadAndPath', translucent: true, translucentZWrite: true, version: 1.5,
  },
  // Snow and ice, the game's own since 0.41 (North Cascades, levels/snowy_mountain art/decalroad: m_snow_road,
  // m_snow_bank; Gridmap's m_gm_ice), over the shared /assets textures those materials use. The grip is the ground's
  // under the decal (terrain materials SnowPacked and Ice, osmTerrainMaterials.js): a decal carries none.
  //   snow: a road of packed snow (surface=snow, winter_road=yes): the snow road whole.
  //   snowCover: the same, part see-through as the game lays it over asphalt: a paved road where it runs through
  //     permanent snow.
  //   snowBank: the ploughed bank along such a road's edges.
  //   ice: an ice road (surface=ice, ice_road=yes).
  snow: {
    name: 'mapng_road_snow', mapTo: 'mapng_road_snow', class: 'Material', persistentId: 'b1f6c2a4-6e1d-4f7a-9c3b-2a8d5e7f1c03',
    Stages: [{
      ambientOcclusionMap: '/assets/materials/decalroad/wet/m_snow_road/t_snow_road_ao.data.png', baseColorMap: '/assets/materials/decalroad/wet/m_snow_road/t_snow_road_b.color.png',
      normalMap: '/assets/materials/decalroad/wet/m_snow_road/t_snow_road_nm.normal.png', normalMapStrength: 0.3,
      roughnessFactor: 0.723, roughnessMap: '/assets/materials/decalroad/wet/m_snow_road/t_snow_road_r.data.png',
    }, {}, {}, {}],
    annotation: 'ASPHALT', dynamicCubemap: true, materialTag0: 'RoadAndPath', translucent: true, translucentZWrite: true, version: 1.5,
  },
  snowCover: {
    name: 'mapng_road_snow_cover', mapTo: 'mapng_road_snow_cover', class: 'Material', persistentId: 'b1f6c2a4-6e1d-4f7a-9c3b-2a8d5e7f1c04',
    Stages: [{
      ambientOcclusionMap: '/assets/materials/decalroad/wet/m_snow_road/t_snow_road_ao.data.png', baseColorMap: '/assets/materials/decalroad/wet/m_snow_road/t_snow_road_b.color.png',
      normalMap: '/assets/materials/decalroad/wet/m_snow_road/t_snow_road_nm.normal.png', normalMapStrength: 0.3,
      opacityFactor: 0.763, opacityMap: '/assets/materials/decalroad/wet/m_snow_road/t_snow_road_o.data.png',
      roughnessFactor: 0.723, roughnessMap: '/assets/materials/decalroad/wet/m_snow_road/t_snow_road_r.data.png',
    }, {}, {}, {}],
    annotation: 'ASPHALT', dynamicCubemap: true, materialTag0: 'RoadAndPath', translucent: true, translucentZWrite: true, version: 1.5,
  },
  snowBank: {
    name: 'mapng_road_snow_bank', mapTo: 'mapng_road_snow_bank', class: 'Material', persistentId: 'b1f6c2a4-6e1d-4f7a-9c3b-2a8d5e7f1c05',
    Stages: [{
      ambientOcclusionMap: '/assets/materials/decalroad/snow/t_snow_bank/t_snow_bank_ao.data.png', baseColorMap: '/assets/materials/decalroad/snow/t_snow_bank/t_snow_bank_b.color.png',
      normalMap: '/assets/materials/decalroad/snow/t_snow_bank/t_snow_bank_nm.normal.png', opacityMap: '/assets/materials/decalroad/snow/t_snow_bank/t_snow_bank_o.data.png',
      roughnessDetailMap: '/assets/materials/decalroad/snow/t_snow_detail/t_snow_details_r.data.png',
      roughnessFactor: 0.8, roughnessMap: '/assets/materials/decalroad/snow/t_snow_bank/t_snow_bank_r.data.png',
    }, {}, {}, {}],
    annotation: 'ASPHALT', castShadows: false, dynamicCubemap: true, materialTag0: 'RoadAndPath', subSurfaceIntensity: 0,
    translucent: true, translucentRecvShadows: true, translucentZWrite: true, version: 1.5,
  },
  // (the look: the shared snow ground's near-white colour tinted to ice blue, smooth and a little mirror-like, over
  // Gridmap's ice normal map. Gridmap's own ice colour is a flat mauve grey made for its test pads: it read as a pink
  // road in the game, 2026-12-15.)
  ice: {
    name: 'mapng_road_ice', mapTo: 'mapng_road_ice', class: 'Material', persistentId: 'b1f6c2a4-6e1d-4f7a-9c3b-2a8d5e7f1c06',
    Stages: [{
      baseColorFactor: [0.72, 0.84, 0.93, 1], baseColorMap: '/assets/materials/tileable/snow/t_snow_ground/t_snow_ground_b.color.png',
      metallicFactor: 0.15, normalMap: '/assets/materials/tileable/soil/m_gm_ice/t_gm_ice_nm.normal.png', normalMapStrength: 0.4,
      roughnessFactor: 0.18,
    }, {}, {}, {}],
    annotation: 'ASPHALT', dynamicCubemap: true, materialTag0: 'RoadAndPath', translucent: true, translucentZWrite: true, version: 1.5,
  },
};

/**
 * A road's winter surface from its tags, or null: 'ice' (surface=ice, ice_road=yes), 'snow' (surface=snow,
 * winter_road=yes). OSM wiki Key:surface, Key:ice_road, Key:winter_road.
 */
export function winterSurface(tags = {}) {
  const s = String(tags.surface ?? '').trim().toLowerCase();
  if (s === 'ice' || tags.ice_road === 'yes') return 'ice';
  if (s === 'snow' || tags.winter_road === 'yes') return 'snow';
  return null;
}

// The snow over a paved road where it runs through permanent snow, as North Cascades lays it: the snow road decal
// 16 to 20 m long over the asphalt and under the lines, a 3 m ploughed bank along each edge.
export const SNOW_COVER_LAYERS = [
  { name: 'snow_cover', material: 'mapng_road_snow_cover', widthScale: 2.0, offset: 0, renderPriority: 7, textureLength: 18, breakAngle: 1, snowRun: true },
  { name: 'snow_bank_left', material: 'mapng_road_snow_bank', width: 3, offset: -1.0, isEdge: true, renderPriority: 2, textureLength: 12, breakAngle: 1, snowRun: true },
  { name: 'snow_bank_right', material: 'mapng_road_snow_bank', width: 3, offset: 1.0, isEdge: true, renderPriority: 2, textureLength: 12, breakAngle: 1, snowRun: true },
];

// Ice over a road (Winter Wonderland, winterWonderland.js: a bridge's deck, a road beside water): the ice road's decal
// over the surface and the snow, under the lines, over the runs of nodes flagged iced.
export const ICE_COVER_LAYERS = [
  { name: 'ice_cover', material: 'mapng_road_ice', widthScale: 2.0, offset: 0, renderPriority: 6, textureLength: 12, breakAngle: 1, iceRun: true },
];

/** An unpaved surface's look: { material, overlay? } (overlay: drawn over it, gravel's stones). */
export function unpavedLook(surface) {
  const s = String(surface ?? '').trim().toLowerCase();
  if (s === 'gravel' || s === 'pebblestone') return { material: 'm_dirt_variation_01', overlay: 'm_dirt_road_gravels' };
  if (s === 'fine_gravel' || s === 'compacted') return { material: 'm_dirt_variation_02' };
  if (s === 'mud') return { material: 'mud_tiretracks' };
  if (s === 'woodchips') return { material: 'm_dirt_road_flows' };
  if (s === 'sand') return { material: UNPAVED_ROAD_MATERIALS.sand.name };
  if (s === 'grass') return { material: UNPAVED_ROAD_MATERIALS.grass.name };
  if (s === 'snow') return { material: UNPAVED_ROAD_MATERIALS.snow.name };
  if (s === 'ice') return { material: UNPAVED_ROAD_MATERIALS.ice.name };
  return { material: GLOBAL_DECAL_MATERIALS.dirtRoad };
}

// Paved surfaces drawn as concrete slabs instead of asphalt.
export const CONCRETE_SURFACES = new Set(['concrete', 'concrete:plates', 'concrete:lanes']);

// Stone and brick paving. The global decal-road library has none, so the
// export ships its own decal-road materials over the game's shared tileable
// textures (the ones Italy, Small Island and West Coast USA pave with; the
// legacy diffuse/specular sets stay version-0 materials, as there). A
// DecalRoad stretches its texture once across its width, so a paved road is
// laid as parallel strips about one texture tile wide (tileM: metres one tile
// of the texture covers, judged from its stone size).
const PAVING_MATERIAL_BASE = {
  class: 'Material',
  alphaRef: 150,
  annotation: 'ASPHALT',
  castShadows: false,
  materialTag0: 'RoadAndPath',
  materialTag1: 'beamng',
  translucent: true,
  translucentZWrite: true,
};

export const PAVING_MATERIALS = {
  // granite setts (surface=sett, cobblestone)
  sett: {
    tileM: 1.0,
    material: {
      ...PAVING_MATERIAL_BASE,
      name: 'mapng_road_sett', mapTo: 'mapng_road_sett', persistentId: 'c5a1e7f2-3b84-4d0e-9a61-5f2d8b0c7a11',
      Stages: [{
        colorMap: '/assets/materials/tileable/paving/t_italy_cobblestone/t_italy_cobblestone_d.color.png',
        normalMap: '/assets/materials/tileable/paving/t_italy_cobblestone/t_italy_cobblestone_n.normal.png',
        specularMap: '/assets/materials/tileable/paving/t_italy_cobblestone/t_italy_cobblestone_s.color.png',
        useAnisotropic: true,
      }, {}, {}, {}],
    },
  },
  // rounded field stones (surface=unhewn_cobblestone)
  cobble: {
    tileM: 1.4,
    material: {
      ...PAVING_MATERIAL_BASE,
      name: 'mapng_road_cobble', mapTo: 'mapng_road_cobble', persistentId: 'c5a1e7f2-3b84-4d0e-9a61-5f2d8b0c7a12',
      Stages: [{
        colorMap: '/assets/materials/tileable/tile/si_cobblestone/si_cobblestone_d.dds',
        normalMap: '/assets/materials/tileable/tile/si_cobblestone/si_cobblestone_n.dds',
        specularMap: '/assets/materials/tileable/tile/si_cobblestone/si_cobblestone_s.dds',
        useAnisotropic: true,
      }, {}, {}, {}],
    },
  },
  // interlocking concrete pavers (surface=paving_stones)
  pavers: {
    tileM: 1.0,
    material: {
      ...PAVING_MATERIAL_BASE,
      name: 'mapng_road_pavers', mapTo: 'mapng_road_pavers', persistentId: 'c5a1e7f2-3b84-4d0e-9a61-5f2d8b0c7a13',
      Stages: [{
        colorMap: '/assets/materials/tileable/tile/italy_bld_hpaver/italy_hpaver_d.dds',
        normalMap: '/assets/materials/tileable/tile/italy_bld_hpaver/italy_hpaver_n.dds',
        specularMap: '/assets/materials/tileable/tile/italy_bld_hpaver/italy_hpaver_s.dds',
        specularPower: 19,
        useAnisotropic: true,
      }, {}, {}, {}],
    },
  },
  // herringbone brick (surface=bricks)
  bricks: {
    tileM: 1.4,
    material: {
      ...PAVING_MATERIAL_BASE,
      name: 'mapng_road_bricks', mapTo: 'mapng_road_bricks', persistentId: 'c5a1e7f2-3b84-4d0e-9a61-5f2d8b0c7a14',
      Stages: [{
        ambientOcclusionMap: '/assets/materials/tileable/brick/t_bricks_herringbone_01/t_bricks_herringbone_01_ao.data.png',
        baseColorMap: '/assets/materials/tileable/brick/t_bricks_herringbone_01/t_bricks_herringbone_01_b.color.png',
        normalMap: '/assets/materials/tileable/brick/t_bricks_herringbone_01/t_bricks_herringbone_01_nm.normal.png',
        roughnessMap: '/assets/materials/tileable/brick/t_bricks_herringbone_01/t_bricks_herringbone_01_r.data.png',
      }, {}, {}, {}],
      version: 1.5,
    },
  },
};

/**
 * A paving as this export lays it: { tileM, material }. With the texture pack's ground sets the level's streets of
 * a paving take one set (services/groundTexturePack.js levelGroundSet): the same material name, its textures and
 * its tile's size from the set. Without one, PAVING_MATERIALS as it is.
 */
export function pavingLook(paving) {
  const base = PAVING_MATERIALS[paving]; if (!base) return base;
  const set = levelGroundSet(paving); if (!set) return base;
  const { specularPower: _sp, ...rest } = base.material;
  return { tileM: set.tileM, material: { ...rest, Stages: [groundStage(set.id), {}, {}, {}], version: 1.5 } };
}

// More strips than this and the tiles grow instead (a wide plaza way).
const PAVING_MAX_STRIPS = 10;

/**
 * The paving (PAVING_MATERIALS key) an OSM surface=* is laid in, or null.
 * Paving stones in the Americas are red brick (historic US downtowns: St.
 * Augustine's old streets), grey concrete pavers elsewhere.
 */
export function pavingOf(surface, { americas = false } = {}) {
  const s = String(surface ?? '').trim().toLowerCase();
  if (s === 'sett' || s === 'cobblestone' || s === 'cobblestone:flattened') return 'sett';
  if (s === 'unhewn_cobblestone') return 'cobble';
  if (s === 'paving_stones' || s.startsWith('paving_stones:')) return americas ? 'bricks' : 'pavers';
  if (s === 'bricks' || s === 'brick' || s === 'clay') return 'bricks';
  return null;
}

/**
 * The strips a paved surface fullWidth wide is laid in: [{ offset, width,
 * textureLength }], offsets from the centre line (metres, + = left).
 */
export function pavingStrips(paving, fullWidth) {
  const { tileM } = pavingLook(paving);
  const n = Math.max(1, Math.min(PAVING_MAX_STRIPS, Math.round(fullWidth / tileM)));
  const w = fullWidth / n;
  // a hair of overlap: no seam of ground between strips on curves
  return Array.from({ length: n }, (_, k) => ({ offset: -fullWidth / 2 + w * (k + 0.5), width: w + 0.04, textureLength: w }));
}

// Metres one texture repeat covers along the road, per surface (official
// usage: BeamNG.Earth 11 for road_asphalt_2lane, West Coast USA 40 for
// road1_concrete, Johnson Valley 88 for m_dirt_road).
export const SURFACE_TEXTURE_LENGTH = { asphalt: 11, concrete: 40, dirt: 88 };

// Decal Road Layer Templates.
//
// Each road is built from several overlapping DecalRoads, matching how base-game
// levels (Italy/ECA) compose roads. Field conventions, derived from real ECA roads:
//   - renderPriority: LOWER renders ON TOP. Lines (1-2) sit above the asphalt
//     surface (14); the optional damage overlay (12) sits just above asphalt.
//   - textureLength: metres the material tiles along the road. Asphalt ~100 to
//     avoid obvious repetition; painted lines 6.4 (dash pattern); edge blends ~8.
//   - breakAngle: spline subdivision threshold (asphalt 2°, thin layers 1°).
//   - startEndFadeMag: fade length applied ONLY at a road's true termini (not at
//     internal chunk joins — see getLayeredRoadDecals), so chunking stays seamless.
//   - distanceFade: [start, end] LOD fade in metres for the big asphalt surface.
//   - drivability: 1 marks the surface as an AI/navigation road (DecalRoad nav).
//
// Geometry: 'widthScale' makes a layer span the full corridor (2 × halfWidth);
// literal 'width' is a full metric width (lines/edge strips). Offsets are in
// halfWidth multiples for edge-relative layers, metres otherwise.
// No fade on the road surface: where two OSM ways meet, both pieces faded
// and the satellite ground showed through the gap (in-game, 2026-10-22).
export const ASPHALT_BASE = {
  name: 'asphalt', material: GLOBAL_DECAL_MATERIALS.asphalt,
  widthScale: 2.0, offset: 0,
  renderPriority: 14, textureLength: SURFACE_TEXTURE_LENGTH.asphalt, breakAngle: 2,
  startEndFadeMag: 0, distanceFade: [250, 150], drivability: 1,
};

// Invisible drivable path at the driving width, used when the asphalt is wider
// (parking lanes / shoulders). Carries the nav metadata instead of the asphalt.
export const AI_PATH_LAYER = {
  name: 'ai_path', material: GLOBAL_DECAL_MATERIALS.invisible,
  renderPriority: 20, textureLength: 10, breakAngle: 2, drivability: 1,
};

const EDGE_BLEND = (width) => ([
  { name: 'edge_left', material: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass, width, offset: -1.0, isEdge: true, mirrorByReversingNodes: true,
    renderPriority: 9, textureLength: 8, breakAngle: 1, startEndFadeMag: 1 },
  { name: 'edge_right', material: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass, width, offset: 1.0, isEdge: true,
    renderPriority: 9, textureLength: 8, breakAngle: 1, startEndFadeMag: 1 },
]);

// Line markings (center/edge/lane-separator paint) are NOT part of the static
// templates — they depend on oneway/lanes tags and are built per corridor by
// buildLineMarkingLayers().
export const ROAD_TEMPLATES = {
  default: [
    ASPHALT_BASE,
    ...EDGE_BLEND(2.0),
  ],
  major: [
    ASPHALT_BASE,
    ...EDGE_BLEND(2.5),
  ],
  minor: [
    ASPHALT_BASE,
    ...EDGE_BLEND(2.0),
  ],
  unpaved: [
    { name: 'dirt', material: GLOBAL_DECAL_MATERIALS.dirtRoad, widthScale: 2.2, offset: 0,
      renderPriority: 14, textureLength: SURFACE_TEXTURE_LENGTH.dirt, breakAngle: 1, startEndFadeMag: 0, drivability: 1 },
  ],
};

// Base (asphalt/dirt) surface render priority per highway class. LOWER renders
// ON TOP, so major roads (13) paint over the minor/service roads (15-16) they
// overlap at junctions and parking-lot mouths, instead of an arbitrary winner.
const SURFACE_RENDER_PRIORITY = {
  motorway: 13, motorway_link: 13,
  trunk: 13, trunk_link: 13,
  primary: 13, primary_link: 13,
  secondary: 14, secondary_link: 14,
  tertiary: 14, tertiary_link: 14,
  residential: 14, living_street: 14, unclassified: 14, road: 14, busway: 14,
  raceway: 14,
  service: 15, track: 15,
};

export function getSurfaceRenderPriority(highway) {
  return SURFACE_RENDER_PRIORITY[highway] ?? 14;
}

// OSM highway type → generated decal styling.
// width: half-width in metres (total road width = 2 × value).
// edgeMaterial: blend strip material along the road/terrain boundary.
export const HIGHWAY_STYLE = {
  motorway:       { width: 8, edgeMaterial: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass },
  motorway_link:  { width: 5, edgeMaterial: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass },
  trunk:          { width: 8, edgeMaterial: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass },
  trunk_link:     { width: 5, edgeMaterial: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass },
  primary:        { width: 8, edgeMaterial: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass },
  primary_link:   { width: 5, edgeMaterial: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass },
  secondary:      { width: 6, edgeMaterial: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass },
  secondary_link: { width: 5, edgeMaterial: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass },
  tertiary:       { width: 5, edgeMaterial: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass },
  tertiary_link:  { width: 4, edgeMaterial: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass },
  residential:    { width: 4, edgeMaterial: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass },
  living_street:  { width: 4, edgeMaterial: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass },
  unclassified:   { width: 4, edgeMaterial: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass },
  road:           { width: 4, edgeMaterial: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass },
  service:        { width: 4, edgeMaterial: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass },
  raceway:        { width: 6, edgeMaterial: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass },
  busway:         { width: 4, edgeMaterial: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass },
  track:          { width: 4, edgeMaterial: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass },
};

export const DEFAULT_ROAD_STYLE = { width: 3, edgeMaterial: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass };

const STABLE_DECAL_WIDTH_HIGHWAYS = new Set([
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
  'secondary',
  'secondary_link',
]);

// A building part that does not reach the ground (a canopy, a roof over a
// forecourt, an overhang on columns, a bridge between buildings).
export function isRaisedBuildingPart(tags = {}) {
  const b = String(tags.building || '').toLowerCase();
  if (['roof', 'canopy', 'carport', 'bridge'].includes(b) || tags['building:part'] === 'roof') return true;
  const minLevel = Number.parseFloat(tags['building:min_level'] ?? tags.min_level);
  const minHeight = Number.parseFloat(tags.min_height);
  return (Number.isFinite(minLevel) && minLevel > 0) || (Number.isFinite(minHeight) && minHeight > 0) || Number.parseInt(tags.layer, 10) > 0;
}

export function getDecalMergeStyleKey(segment) {
  const tags = segment?.tags || {};
  return JSON.stringify([
    segment?.highway || tags.highway || '',
    segment?.layer ?? getEffectiveRoadLayer(tags),
    tags.name || '',
    tags.ref || '',
    tags.oneway || '',
    tags.surface || '',
    // (one lane layout per drawn piece: a merged run is painted from its
    // first way's tags, so a 100 m passing lane joined to the two-lane road
    // after it carried its third lane on to the next side road, or lost it,
    // by the order the ways came in)
    tags.lanes || '',
    tags['lanes:forward'] || '',
    tags['lanes:backward'] || '',
    tags['lanes:both_ways'] || '',
    tags.width || '',
    tags['mapng:carriageway_width'] || '',
    tags['mapng:width_cap'] || '',
    // (and where its line lies across the lanes: a way with placement tags moved apart from one without, lanePlacement.js)
    Object.keys(tags).filter((k) => /^placement(:|$)/.test(k)).sort().map((k) => `${k}=${tags[k]}`).join(';'),
    // (and its lanes' own widths: a turn lane narrowing on the next way is a different road layout)
    Object.keys(tags).filter((k) => /^width:lanes(:|$)/.test(k)).sort().map((k) => `${k}=${tags[k]}`).join(';'),
    // (and its street parking: a merged run took its first way's, and a street mapped perpendicular, parallel,
    // perpendicular came out perpendicular all the way, the parallel stretch as wide and striped as the rest
    // (thecoachtoma's apartment-block street, Kaunas, Discord 2026-11-27))
    Object.keys(tags).filter((k) => /^parking(:|$)/.test(k)).sort().map((k) => `${k}=${tags[k]}`).join(';'),
    // (a way whose lanes change from its first node to its last, placement or width:lanes :start / :end, never joined to
    // another: the change runs over its own length, measured along it)
    Object.keys(tags).some((k) => /^(placement|width:lanes)(:forward|:backward)?:(start|end)$/.test(k)) ? String(segment?.sourceFeature?.id ?? segment?.id ?? '') : '',
    // (a drawbridge span stays its own segment: the structure solver keeps
    // the whole bridge low by it)
    tags.bridge === 'movable' || (!!tags['bridge:movable'] && tags['bridge:movable'] !== 'no'),
    // (a tunnel or a bridge is its own piece, whatever the layer of the road leading to it: a tunnel and its open
    // approach, both mapped at layer -1, were joined into one road with the approach's tags; the tunnel was lost
    // and every street over it was lifted onto decks to cross it, a station square 6 m in the air)
    tags.tunnel && tags.tunnel !== 'no' ? String(tags.tunnel) : '',
    tags.bridge && tags.bridge !== 'no' ? 'bridge' : '',
    tags.covered && tags.covered !== 'no' ? 'covered' : '',
  ]);
}

export function getDecalWidthCorridorKey(segment) {
  const tags = segment?.tags || {};
  return JSON.stringify([
    segment?.highway || tags.highway || '',
    segment?.layer ?? getEffectiveRoadLayer(tags),
    tags.name || '',
    tags.ref || '',
    tags.oneway || '',
  ]);
}

export function hasWidthTags(tags = {}) {
  // (mapng:carriageway_width: measured between the street's buildings, streetWidths.js)
  return ['width', 'lanes', 'lanes:forward', 'lanes:backward', 'mapng:carriageway_width']
    .some((key) => tags[key] !== undefined && String(tags[key]).trim() !== '');
}

// Corridor driving width for ways that carry no lanes / width tag: the most
// common width among the corridor's tagged ways, so an untagged piece of a
// four-lane road isn't drawn at the two-lane default. Tagged ways keep their
// own width — evening those out to the widest one painted all of Big
// Cottonwood Canyon Road (2 lanes, with 3-lane passing stretches and one
// 4-lane block) at four-lane width, running up the cut slopes beside it.
export function buildStableDecalHalfWidthMap(roads = []) {
  const widthGroups = new Map();

  for (const road of roads) {
    const tags = road?.tags || {};
    const highway = tags.highway || road?.highway;
    if (!STABLE_DECAL_WIDTH_HIGHWAYS.has(highway)) continue;

    const members = Array.isArray(road.members) && road.members.length > 0 ? road.members : [road];
    const key = getDecalWidthCorridorKey(road);
    const counts = widthGroups.get(key) || new Map();
    for (const member of members) {
      const memberTags = member?.tags || {};
      if (!hasWidthTags(memberTags)) continue;
      const isOneWay = isOneWayRoad(memberTags);
      const style = HIGHWAY_STYLE[highway] ?? DEFAULT_ROAD_STYLE;
      const halfWidth = estimateRoadHalfWidth(memberTags, highway, isOneWay, style.width);
      if (Number.isFinite(halfWidth) && halfWidth > 0) counts.set(halfWidth, (counts.get(halfWidth) || 0) + 1);
    }
    widthGroups.set(key, counts);
  }

  const stableMap = new Map();
  for (const [key, counts] of widthGroups.entries()) {
    let best = 0;
    let bestCount = 0;
    for (const [width, count] of counts) {
      if (count > bestCount || (count === bestCount && width > best)) {
        best = width;
        bestCount = count;
      }
    }
    if (bestCount > 0) stableMap.set(key, best);
  }

  return stableMap;
}

export function getMergedRoadRenderTags(segmentFeature) {
  const sourceTags = segmentFeature?.sourceFeature?.tags || {};
  const members = Array.isArray(segmentFeature?.members) && segmentFeature.members.length > 0
    ? segmentFeature.members
    : [segmentFeature];
  const memberTags = members.map((member) => member?.tags || {});
  const highway = segmentFeature?.highway || sourceTags.highway;

  const laneMarkingsWanted = memberTags.some((tags) => shouldUseLaneMarkings(highway, tags));
  const grassEdgeWanted = memberTags.some((tags) => shouldUseGrassEdgeBlend(highway, tags));

  const renderTags = { ...sourceTags };
  if (laneMarkingsWanted) {
    // Merged corridors should retain lane paint when any member segment called for it.
    renderTags.lane_markings = 'yes';
  }
  if (grassEdgeWanted) {
    const surface = String(renderTags.surface ?? '').trim().toLowerCase();
    if (surface && UNPAVED_SURFACES.has(surface)) {
      delete renderTags.surface;
    }
  }

  return renderTags;
}

function normalizeGeoVector(from, to) {
  if (!from || !to) return null;
  const avgLatRad = (((from.lat || 0) + (to.lat || 0)) * 0.5 * Math.PI) / 180;
  const vx = ((to.lng || 0) - (from.lng || 0)) * Math.cos(avgLatRad);
  const vy = (to.lat || 0) - (from.lat || 0);
  const len = fastHypot(vx, vy);
  if (len < 1e-12) return null;
  return { x: vx / len, y: vy / len };
}

function getSegmentEndpointDirection(segmentFeature, isStart) {
  const geometry = segmentFeature?.geometry;
  if (!Array.isArray(geometry) || geometry.length < 2) return null;
  if (isStart) {
    return normalizeGeoVector(geometry[0], geometry[1]);
  }
  return normalizeGeoVector(geometry[geometry.length - 1], geometry[geometry.length - 2]);
}

function getEntryEndpointDirection(entry) {
  const geometry = entry?.road?.geometry;
  if (!Array.isArray(geometry) || geometry.length < 2) return null;
  if (entry.isStart) {
    return normalizeGeoVector(geometry[0], geometry[1]);
  }
  return normalizeGeoVector(geometry[geometry.length - 1], geometry[geometry.length - 2]);
}

export function getEndpointTrimProfile(segmentFeature, nodeKey, isStart, intersections) {
  const empty = { center: 0, pos: 0, neg: 0 };
  if (!nodeKey || !intersections?.has(nodeKey)) return empty;

  const entries = intersections.get(nodeKey) || [];
  if (entries.length < 2) return empty;

  const selfDir = getSegmentEndpointDirection(segmentFeature, isStart);
  if (!selfDir) {
    return {
      center: JUNCTION_MARKING_TRIM_M,
      pos: JUNCTION_MARKING_TRIM_M,
      neg: JUNCTION_MARKING_TRIM_M,
    };
  }

  const members = Array.isArray(segmentFeature?.members) && segmentFeature.members.length > 0
    ? segmentFeature.members
    : [segmentFeature];
  const memberIds = new Set(members.map((member) => member?.id).filter(Boolean));
  if (segmentFeature?.id) memberIds.add(segmentFeature.id);

  const others = [];
  for (const entry of entries) {
    const otherId = entry?.road?.id;
    if (otherId && memberIds.has(otherId)) continue;
    // Ignore minor connectors (driveways, paths, …) — they shouldn't break paint.
    const otherHighway = entry?.road?.highway || entry?.road?.tags?.highway || '';
    if (MINOR_CROSSING_HIGHWAYS.has(otherHighway)) continue;
    const dir = getEntryEndpointDirection(entry);
    if (!dir) continue;
    const dotAgainstBack = (-selfDir.x * dir.x) + (-selfDir.y * dir.y);
    others.push({ dir, dotAgainstBack });
  }

  if (others.length === 0) {
    // Only minor connectors (or degenerate geometry) meet here — keep paint running.
    return empty;
  }

  let continuationIndex = -1;
  let continuationDot = -Infinity;
  for (let i = 0; i < others.length; i++) {
    if (others[i].dotAgainstBack > continuationDot) {
      continuationDot = others[i].dotAgainstBack;
      continuationIndex = i;
    }
  }
  const hasContinuation = continuationDot > 0.82;

  let hasPosBranch = false;
  let hasNegBranch = false;
  const CROSS_EPS = 0.08;

  for (let i = 0; i < others.length; i++) {
    if (hasContinuation && i === continuationIndex) continue;
    const dir = others[i].dir;
    const cross = (selfDir.x * dir.y) - (selfDir.y * dir.x);
    if (cross > CROSS_EPS) hasNegBranch = true;
    else if (cross < -CROSS_EPS) hasPosBranch = true;
    else {
      hasPosBranch = true;
      hasNegBranch = true;
    }
  }

  const trimCenter = !hasContinuation || (hasPosBranch && hasNegBranch);
  return {
    center: trimCenter ? JUNCTION_MARKING_TRIM_M : 0,
    pos: hasPosBranch ? JUNCTION_MARKING_TRIM_M : 0,
    neg: hasNegBranch ? JUNCTION_MARKING_TRIM_M : 0,
  };
}

// OSM highway types to exclude from road generation (non-vehicle ways).
export const ROAD_SKIP = NON_DRIVEABLE_HIGHWAYS;

// Major roads receive full markings (double-yellow centre + white edge lines).
export const MAJOR_ROAD_MARKINGS = new Set([
  'motorway', 'motorway_link',
  'trunk', 'trunk_link',
  'primary', 'primary_link',
  'secondary', 'secondary_link',
]);

// Mid-tier roads get a lighter dashed-centre marking (no edge lines).
const MINOR_MARKED_HIGHWAYS = new Set([
  'tertiary', 'tertiary_link',
]);

// Grass edge blends are useful mainly on higher class paved roads.
const GRASS_EDGE_BLEND_HIGHWAYS = new Set([
  'motorway', 'motorway_link',
  'trunk', 'trunk_link',
  'primary', 'primary_link',
  'secondary', 'secondary_link',
]);

export const UNPAVED_SURFACES = new Set([
  'dirt', 'earth', 'gravel', 'fine_gravel', 'ground', 'mud', 'sand',
  'rock', 'scree', 'grass', 'compacted', 'unpaved', 'pebblestone',
  'snow', 'ice',
]);

/**
 * Infer that a road should not receive lane paint from OSM tags.
 *
 * Explicit lane_markings=no always disables paint. Unpaved surfaces are also
 * treated as unmarked unless tags explicitly force lane markings on.
 */
function isLikelyUnmarkedRoad(tags = {}) {
  const laneMarkings = String(tags.lane_markings ?? '').trim().toLowerCase();
  if (laneMarkings === 'yes') return false;
  if (laneMarkings === 'no') return true;

  const surface = String(tags.surface ?? '').trim().toLowerCase();
  if (!surface) return false;
  return UNPAVED_SURFACES.has(surface);
}

/**
 * Decide if this highway class should get white/yellow lane line decals.
 */
export function shouldUseLaneMarkings(highway, tags = {}) {
  if (!exportState.paintOn.markings) return false;
  if (!MAJOR_ROAD_MARKINGS.has(highway) && !MINOR_MARKED_HIGHWAYS.has(highway)) return false;
  return !isLikelyUnmarkedRoad(tags);
}

/**
 * Decide if this road should get asphalt-to-grass blend edge decals.
 */
export function shouldUseGrassEdgeBlend(highway, tags = {}) {
  if (!GRASS_EDGE_BLEND_HIGHWAYS.has(highway)) return false;
  const surface = String(tags.surface ?? '').trim().toLowerCase();
  // If explicitly unpaved, skip asphalt-grass edge blend.
  if (surface && UNPAVED_SURFACES.has(surface)) return false;
  return true;
}

export function shouldGenerateDecalRoads(highway, tags = {}) {
  if (!highway || ROAD_SKIP.has(highway)) return false;
  if (tags.area === 'yes') return false;


  if (highway === 'service') return false;

  const service = String(tags.service ?? '').trim().toLowerCase();
  if (['parking_aisle', 'driveway', 'alley', 'emergency_access'].includes(service)) {
    return false;
  }

  return true;
}

/**
 * Detect oneway=-1/reverse: travel runs against the OSM digitization order.
 */
export function isReverseOneWayRoad(tags = {}) {
  const value = String(tags.oneway ?? '').trim().toLowerCase();
  return value === '-1' || value === 'reverse';
}

/**
 * Build the DecalRoad AI/navigation metadata for one road corridor
 * (DecalRoad.md §Navigation / AI pathfinding fields).
 *
 * Applied only to the drivable base layer; paint/edge layers stay visual-only.
 * Mirrors the map.json segment logic in beamngMapNavigation.js so AI behavior
 * is consistent across road modes:
 *   - oneWay follows node order; flipDirection covers oneway=-1/reverse.
 *   - manual lanes from lanes/lanes:forward/lanes:backward tags (autoLanes off).
 *   - private/track roads are gated and hidden from the navigation display.
 */
export function getDecalRoadNavMetadata(highway, tags = {}, { leftHandTraffic = false, givesWay = false } = {}) {
  const oneWay = isOneWayRoad(tags);
  const meta = { ...inferManualLaneData(highway, tags, oneWay, leftHandTraffic) };
  // Road hierarchy for junction priority (beamngMapNavigation.inferRoadDrivability).
  meta.drivability = Math.round((inferRoadDrivability(highway, tags) - (givesWay ? GIVE_WAY_DRIVABILITY_STEP : 0)) * 1000) / 1000;
  // Only a mapped maxspeed: without it BeamNG derives a speed itself.
  const speedLimit = parseMaxspeedMps(tags);
  if (speedLimit) meta.speedLimit = speedLimit;

  if (oneWay) {
    meta.oneWay = true;
    if (isReverseOneWayRoad(tags)) meta.flipDirection = true;
  }

  const access = String(tags.access ?? '').trim().toLowerCase();
  const service = String(tags.service ?? '').trim().toLowerCase();
  if (access === 'private' || service === 'driveway' || highway === 'track') {
    meta.gatedRoad = true;
    meta.hiddenInNavi = true;
  }

  return meta;
}

/**
 * Parse a strictly positive integer, returning 0 when invalid.
 */
export function parsePositiveInt(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}
