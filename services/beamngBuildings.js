/**
 * Textured OSM buildings for BeamNG exports.
 *
 * Replaces the flat vertex-coloured extrusions with walls and roofs dressed in
 * BeamNG's own global trim sheets and tileables (all under /assets/, so no
 * link mirroring), the way BeamNG.Earth builds its buildings
 * (refs/BeamNG.Earth-main/server/buildings.py, MIT):
 *
 *   - window sheets: t_highrise_plaster (4 bands, one floor each: tall
 *     windows, panel windows, sash windows on plaster, sash windows on brick)
 *     and t_highrise_metal (curtain wall, office glazing, shopfront with
 *     awnings). 1024 px covers TILE_PX_M of wall; every wall gets a whole
 *     number of window bays so no window is cut at a corner. The plaster
 *     sheet's emissive map lights the windows at night;
 *   - houses: plain siding / stucco / brick walls with sash windows laid
 *     over them, pitched roofs of slate, shingle or clay;
 *   - sheds, garages and warehouses: plain tileables (siding, corrugated
 *     metal, precast panel) with flat or metal roofs;
 *   - a region decides the habits (brick share, wall kinds, roof pitch and
 *     colours) and a hash of each footprint picks within them, so the same
 *     building always comes out the same.
 *
 * OSM tags win where present: height, building:levels, roof:shape,
 * building:material, building:colour, roof:colour, shop/amenity on the
 * ground floor.
 *
 * buildTexturedBuildings() returns THREE meshes already in BeamNG world space
 * (metres, Z up) with one geometry group per material; their material names
 * match getBuildingMaterialDefs().
 */
import { xmasLightStage, XMAS_LIGHT_FLAGS, eaveSwag, LIGHT_SWAGS, LIGHT_SWAG_NAMES, EAVE_LIGHT_SHARE, EAVE_LIGHT_MAX_PERIMETER_M } from './winterWonderland.js';
import { box as detailBox, streetIndex, passageOpenings, tubeOpenings, passageCrossings, passageInside, parapet, stringCourse, shopfronts, entrance, garageDoors, hotelCanopy, hangingSign, CANOPY_COLOURS, PUB_SIGN_COLOURS, PUB_FASCIAS, chimney, roofPlant, churchTower, mosque, silo, naveRect, PARAPET, BATTLEMENTS, battlements, salientCorners, sentryBox, cornerTower, fortGate, castleCorners, mappedTower } from './buildingDetails.js';
import { roofParts } from './roofParts.js';
import { skeletonRoof, gableEnds } from './roofSkeleton.js';
import * as THREE from 'three';
import { buildingUse, businessTagsByBuilding, isHistoricBuilding } from './buildingUses.js';
import { planFountains, buildFountain, FOUNTAIN_MATERIAL_STAGES } from './fountains.js';
import { planPools, buildPool, POOL_MATERIAL_STAGES } from './pools.js';
import { planDams, buildDam, damBeside, damKind } from './dams.js';
import { planPitches, buildPitch, planSeating, buildSeating, drapedMesh, SPORTS_MATERIAL_STAGES, SPORTS_MATERIAL_FLAGS } from './sportsFields.js';
import { planRaceways, buildRaceway, planRacewayAreas, carriagewayTest, tracksideStands, dragStartFirst } from './racetracks.js';
import { planFieldPoles, planStandLights, planTrackPoles } from './sportsLights.js';
import { fastHypot } from './fastMath.js';

// ── Materials ───────────────────────────────────────────────────────────────

const TRIM = '/assets/materials/trim';
const TILE = '/assets/materials/tileable';

const pbr = (dir, base, { emissive = false, metallic = false } = {}) => ({
  baseColorMap: `${dir}/${base}_b.color.png`,
  normalMap: `${dir}/${base}_nm.normal.png`,
  roughnessMap: `${dir}/${base}_r.data.png`,
  ambientOcclusionMap: `${dir}/${base}_ao.data.png`,
  ...(metallic ? { metallicMap: `${dir}/${base}_m.data.png` } : {}),
  ...(emissive ? { emissiveMap: `${dir}/${base}_e.color.png` } : {}),
});

// a PBR set without an AO map, and an older diffuse + normal set (_d / _n)
const pbrNoAo = (dir, base) => ({
  baseColorMap: `${dir}/${base}_b.color.png`,
  normalMap: `${dir}/${base}_nm.normal.png`,
  roughnessMap: `${dir}/${base}_r.data.png`,
});
const legacy = (dir, base, roughness) => ({
  baseColorMap: `${dir}/${base}_d.dds`,
  normalMap: `${dir}/${base}_n.dds`,
  roughnessFactor: roughness,
});

import { applyTexturePack, isPackKey, packIdOf, packKey, packMaterialName, WINDOW_SHEET_ID } from './buildingTexturePack.js';

export const BUILDING_MATERIALS = {
  facade: 'mapng_bld_facade',
  shop: 'mapng_bld_shop',
  office: 'mapng_bld_office',
  siding: 'mapng_bld_siding',
  stucco: 'mapng_bld_stucco',
  brick: 'mapng_bld_brick',
  stone: 'mapng_bld_stone',
  metalwall: 'mapng_bld_metalwall',
  panel: 'mapng_bld_panel',
  roofFlat: 'mapng_bld_roof_flat',
  // (strings of Christmas lights along the eaves, Winter Wonderland: winterWonderland.js)
  xmasLights: 'mapng_bld_xmas_lights',
  // (snow lying on the roofs, Winter Wonderland)
  roofSnow: 'mapng_bld_roof_snow',
  roofSlate: 'mapng_bld_roof_slate',
  roofShingle: 'mapng_bld_roof_shingle',
  roofMetal: 'mapng_bld_roof_metal',
  // variants (each a family's alternative, picked per building)
  brickEca: 'mapng_bld_brick_eca',
  brickDark: 'mapng_bld_brick_dark',
  brickPainted: 'mapng_bld_brick_painted',
  brickWhite: 'mapng_bld_brick_white',
  cladding: 'mapng_bld_cladding',
  claddingOld: 'mapng_bld_cladding_old',
  plaster: 'mapng_bld_plaster',
  rendered: 'mapng_bld_rendered',
  stoneClean: 'mapng_bld_stone_clean',
  stoneFacade: 'mapng_bld_stone_facade',
  stoneMixed: 'mapng_bld_stone_mixed',
  blockwall: 'mapng_bld_blockwall',
  concrete: 'mapng_bld_concrete',
  metalWhite: 'mapng_bld_metal_white',
  // the game's own doors: East Coast USA's door and window sheet (white,
  // tinted per door), Italy's roll-up shutter for garages
  doors: 'mapng_bld_doors',
  rollupDoor: 'mapng_bld_rollup_door',
  roofRounded: 'mapng_bld_roof_rounded',
  roofItaly: 'mapng_bld_roof_italy',
  roofOchre: 'mapng_bld_roof_ochre',
  roofSlateTiles: 'mapng_bld_roof_slate_tiles',
  roofWood: 'mapng_bld_roof_wood',
  roofTin: 'mapng_bld_roof_tin',
  // fountains (services/fountains.js): their falling water (standing water is WaterBlocks)
  fountainSpray: 'mapng_fountain_spray',
  // greenhouses: clear glass walls and roof
  glass: 'mapng_bld_glass',
  // smooth stone: fountains
  marbleCut: 'mapng_bld_marble_cut',
  smoothConcrete: 'mapng_bld_smooth_concrete',
  // swimming pools (services/pools.js)
  poolTile: 'mapng_pool_tile',
  poolDeck: 'mapng_pool_deck',
  // sports fields (services/sportsFields.js)
  linePaint: 'mapng_sport_line_paint',
  turf: 'mapng_sport_turf',
  dirt: 'mapng_sport_dirt',
  sand: 'mapng_sport_sand',
  chainlink: 'mapng_sport_chainlink',
  netting: 'mapng_sport_netting',
};

// Lit windows at night: the window sheets' emissive maps scaled by the
// building object's instanceColor, which the environment's night lights set
// to the glow colour at dusk and to black at dawn (the buildings TSStatic is
// flagged nightEmissive; core/environment.lua). The official materials of
// these sheets never enable it.
const NIGHT_WINDOWS = { emissiveFactor: [1, 1, 1], instanceEmissive: true, emissiveIntensityNits: 60 };

const MATERIAL_STAGES = {
  facade: { ...pbr(`${TRIM}/plaster/t_highrise_plaster`, 't_highrise_plaster', { emissive: true, metallic: true }), ...NIGHT_WINDOWS },
  shop: { ...pbr(`${TRIM}/metal/t_highrise_metal`, 't_highrise_metal', { emissive: true, metallic: true }), ...NIGHT_WINDOWS },
  office: {
    ...pbr(`${TRIM}/metal/t_highrise_metal`, 't_highrise_metal', { emissive: true, metallic: true }),
    ...NIGHT_WINDOWS,
    baseColorMap: `${TRIM}/metal/t_highrise_metal/t_highrise_metal_02_b.color.png`,
  },
  siding: pbr(`${TILE}/wood/weatherboards`, 't_weatherboards'),
  stucco: pbr(`${TILE}/plaster/m_stucco_white`, 't_stucco_white'),
  brick: pbr(`${TILE}/brick/brick_plain`, 't_bricks_red_01'),
  stone: pbr(`${TILE}/brick/stone_brick_irregular`, 't_stone_brick_irregular'),
  metalwall: { baseColorMap: `${TILE}/metal/m_metal_wall_corrugate/t_metal_wall_corrugated_b.color.png`, roughnessFactor: 0.6 },
  panel: { baseColorMap: `${TILE}/concrete/concrete_precast1/t_concrete_precast1_b.color.png`, roughnessFactor: 0.9 },
  roofFlat: { baseColorMap: `${TILE}/roofing/asphalt_roof/t_asphalt_roof_b.color.png`, roughnessFactor: 0.9, metallicFactor: 0 },
  roofSlate: pbr(`${TILE}/roofing/m_roof_slates_square`, 't_roof_slates_square'),
  roofShingle: {
    baseColorMap: '/assets/materials/baked_props/utah_roof_shingles/utah_roof_shingles_d.dds',
    normalMap: '/assets/materials/baked_props/utah_roof_shingles/utah_roof_shingles_n.dds',
    roughnessFactor: 0.85,
  },
  roofMetal: pbr(`${TILE}/metal/cladding_zinc`, 't_metal_cladded_zinc', { metallic: true }),
  brickEca: legacy(`${TILE}/brick/eca_bld_bricks`, 'eca_bld_bricks', 0.85),
  brickDark: { baseColorMap: `${TILE}/brick/eca_bld_bricks_dark/eca_bld_bricks_dark_d.dds`, normalMap: `${TILE}/brick/eca_bld_bricks/eca_bld_bricks_n.dds`, roughnessFactor: 0.85 },
  brickPainted: {
    baseColorMap: `${TILE}/brick/brick_painted/t_brick_painted_b.color.png`,
    normalMap: `${TILE}/brick/brick_painted/t_brick_plain_nm.normal.png`,
    roughnessMap: `${TILE}/brick/brick_painted/t_brick_plain_r.data.png`,
    ambientOcclusionMap: `${TILE}/brick/brick_painted/t_brick_plain_ao.data.png`,
  },
  brickWhite: pbr(`${TILE}/brick/t_brick_white_paint_01`, 't_brick_white_paint_01'),
  cladding: legacy(`${TILE}/wood/eca_bld_woodcladding_new`, 'eca_bld_woodcladding_new', 0.8),
  claddingOld: legacy(`${TILE}/wood/eca_bld_woodcladding_old`, 'eca_bld_woodcladding_01', 0.85),
  plaster: pbrNoAo(`${TILE}/plaster/m_plaster_float`, 't_plaster_float'),
  rendered: legacy(`${TILE}/plaster/eca_bld_modernwall`, 'eca_bld_modernwall', 0.8),
  stoneClean: legacy(`${TILE}/stone/eca_bld_stone_clean`, 'eca_bld_stone_clean', 0.85),
  stoneFacade: { baseColorMap: `${TILE}/stone/m_stone_facade/t_stone_facade_d.color.png`, normalMap: `${TILE}/stone/m_stone_facade/t_stone_facade_nm.normal.png`, roughnessFactor: 0.85 },
  stoneMixed: pbr(`${TILE}/stone/m_stonebrick_mixed_01`, 't_stonebrick_mixed_01'),
  blockwall: pbr(`${TILE}/brick/ind_blockwall`, 't_concrete_cinderblock_01'),
  concrete: legacy(`${TILE}/concrete/eca_bld_concrete`, 'eca_bld_concrete', 0.9),
  metalWhite: pbr(`${TILE}/metal/corrugated_modern`, 't_metal_corrugated_01', { metallic: true }),
  doors: {
    baseColorMap: '/assets/materials/atlas/eca_doors_windows/eca_doors_windows_b.color.png',
    normalMap: '/assets/materials/atlas/eca_doors_windows/eca_doors_windows_nm.normal.png',
    roughnessMap: '/assets/materials/atlas/eca_doors_windows/eca_doors_windows_r.data.png',
  },
  rollupDoor: pbrNoAo(`${TILE}/metal/t_italy_bld_rollupdoor`, 't_italy_bld_rollupdoor'),
  roofRounded: pbr(`${TILE}/roofing/m_roof_slates_rounded`, 't_roof_slates_rounded'),
  roofItaly: pbrNoAo(`${TILE}/roofing/t_italy_bld_roof_tiles`, 't_italy_bld_roof_tiles'),
  roofOchre: pbr(`${TILE}/roofing/m_roof_slates_ochre`, 't_roof_slates_ochre'),
  roofSlateTiles: pbrNoAo(`${TILE}/roofing/t_slate_rooftiles_01`, 't_slate_rooftiles_01'),
  roofWood: pbr(`${TILE}/roofing/eca_bld_wood_rooftiles`, 't_eca_bld_wood_rooftiles'),
  roofTin: pbr(`${TILE}/metal/m_si_metal_roof`, 't_si_metal_roof', { metallic: true }),
  marbleCut: pbr(`${TILE}/stone/m_marble_cut`, 't_marble_cut'),
  glass: { baseColorFactor: [0.8, 0.9, 0.88, 1], opacityFactor: 0.28, roughnessFactor: 0.08, metallicFactor: 0 },
  xmasLights: xmasLightStage(),
  roofSnow: pbr(`${TILE}/snow/t_snow_ground`, 't_snow_ground'),
  smoothConcrete: pbr(`${TILE}/concrete/m_concrete_floor_polish`, 't_concrete_smooth_large'),
  ...FOUNTAIN_MATERIAL_STAGES,
  ...POOL_MATERIAL_STAGES,
  ...SPORTS_MATERIAL_STAGES,
};

/** BeamNG material definitions for every name in BUILDING_MATERIALS. */
// facadeEmissiveMap: the level's own night map for the plaster window sheet
// (public/beamng_facade_e.png, scripts/build-facade-emissive.py: the
// official one lights only the panel-window band, so houses stayed dark).
export const FACADE_EMISSIVE_FILE = 'beamng_facade_e.png';

export function getBuildingMaterialDefs({ facadeEmissiveMap = null } = {}) {
  const defs = {};
  for (const [key, name] of Object.entries(BUILDING_MATERIALS)) {
    const stage = { ...MATERIAL_STAGES[key], vertColor: true };
    if (key === 'facade' && facadeEmissiveMap) stage.emissiveMap = facadeEmissiveMap;
    defs[name] = {
      name,
      mapTo: name,
      class: 'Material',
      version: 1.5,
      annotation: 'BUILDINGS',
      Stages: [stage, {}, {}, {}],
      translucentBlendOp: 'None',
      // (falling water: a thin sheet seen from both sides, added over what is behind it)
      // (a greenhouse's glass: see-through, both sides drawn, no shadow inside)
      ...(key === 'glass' ? { translucent: true, translucentBlendOp: 'LerpAlpha', translucentZWrite: false, doubleSided: true, castShadows: false } : {}),
      ...(key === 'fountainSpray' ? { translucent: true, translucentBlendOp: 'Add', translucentZWrite: false, doubleSided: true, castShadows: false } : {}),
      // (fences and nets: cut out by their opacity, both sides drawn)
      ...(SPORTS_MATERIAL_FLAGS[key] || {}),
      ...(key === 'xmasLights' ? XMAS_LIGHT_FLAGS : {}),
    };
  }
  return defs;
}

// ── Sheet layout (measured from the 0.40 textures) ───────────────────────────

const TILE_PX_M = 12.0;     // m of wall per 1024 px of a window sheet
const SIDING_UV_M = 3.0;    // m per repeat of plain wall tileables
const ROOF_UV_M = 6.0;      // m per repeat of roof tileables
// Each roof texture at the size of what it shows (the rows in one image times a real course: scratch/buildings/
// rooftex.py and its sheet). At 6 m for all, a square slate was 0.75 m tall and a clay barrel tile 1.5 m long: roofs
// read as oversized. Shingles (about 45 fine rows an image) and the plain flat roof keep 6 m.
const ROOF_UV_BY_MAT = {
  roofSlate: 1.8,        // 8 rows of slates at about 22 cm
  roofSlateTiles: 2.6,   // 12 rows
  roofRounded: 1.4,      // 6 rows of fish-scale tiles
  roofItaly: 1.6,        // 4 rows of barrel tiles at about 40 cm
  roofOchre: 1.4,        // 4 rows of flat interlocking tiles
  roofWood: 1.4,         // 6 rows of wood shingles
  roofTin: 3.0,          // 7 standing seams at about 43 cm
  roofMetal: 3.0,
};
// The optional texture pack's sets of this build (services/buildingTexturePack.js; set by buildTexturedBuildings: each
// thread builds one level at a time) and a pack material's own size.
let packSets = null;
// Winter Wonderland (winterWonderland.js): snow lies on every roof. Set for the length of one buildTexturedBuildings
// call; the builder below then writes a roof material's faces as snow, untinted.
let winterRoofs = false;
const SNOW_ROOF_TINT = [0.97, 0.98, 1];
const isRoofMat = (mat) => typeof mat === 'string' && mat.startsWith('roof') && mat !== 'roofSnow';
const packUvM = (mat) => (packSets && isPackKey(mat) ? packSets[packIdOf(mat)]?.metresPerRepeat : null);
const roofUvM = (mat) => packUvM(mat) || ROOF_UV_BY_MAT[mat] || ROOF_UV_M;
const wallUvM = (mat) => packUvM(mat) || SIDING_UV_M;
const BANDS = 4;
// [band index (0 = image top), bays per sheet width, allowed bay indices or null for continuous]
const BAND_TALL = [0, 3, null];
const BAND_PANEL = [1, 4, null];
const BAND_SASH = [2, 5, [0, 2, 3]];   // bays 1 and 4 are black "open" windows
const BAND_BRICK = [3, 5, null];
const BAND_CURTAIN = [0, 5, null];     // t_highrise_metal
const BAND_OFFICE = [1, 4, null];
const BAND_SHOP = [2, 2, null];
// One sash window (with sill) cut from the plaster sheet: u0, u1, v0, v1.
const WIN_UV = [53 / 1024, 154 / 1024, 1 - (512 + 238) / 1024, 1 - (512 + 45) / 1024];
// The same sash window from band 2's bay 3, which the night map
// (public/beamng_facade_e.png) leaves unlit: a house nobody is home in.
const WIN_UV_DARK = [664 / 1024, 765 / 1024, WIN_UV[2], WIN_UV[3]];
const HOUSE_LIT_SHARE = 0.4;
const HOTEL_LIT_SHARE = 0.85;   // (a hotel's rooms: most lit at night)   // (0.65 read as a street with every house awake; about four in ten at night)
const WIN_W = 1.05;
const WIN_H = 1.75;
const WIN_SILL = 0.85;
const HOUSE_BAY_M = 3.4;
const WIN_OUT_M = 0.03;
const FOUNDATION_M = 0.6;
const ROOF_OVERHANG_M = 0.35;
// A pitched roof is a slab: its underside (painted soffit boards under the
// overhang) this far under the tiles, fascia boards round its edges. The
// tiles alone face up only: seen from under the eaves the overhang was gone.
const ROOF_THICK_M = 0.12;
const SOFFIT_TINT = [0.93, 0.92, 0.9];
const RECT_FILL = 0.85;     // footprint / oriented-box area needed for a pitched roof
const RECT_FILL_TAGGED = 0.75;   // ... where its roof shape is mapped (an octagonal tower's fills 0.83)

const bandV = (band) => {
  const eps = 1.5 / 1024;
  const k = band[0];
  return [1 - (k + 1) / BANDS + eps, 1 - k / BANDS - eps];
};

// ── Deterministic choices ───────────────────────────────────────────────────

function hash01(...parts) {
  let h = 2166136261;
  const s = parts.join('|');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

const pick = (list, r) => list[Math.min(list.length - 1, Math.floor(r * list.length))];

const pickShare = (shares, r) => {
  let acc = 0;
  for (const [value, share] of shares) {
    acc += share;
    if (r < acc) return value;
  }
  return shares[shares.length - 1][0];
};

// ── Regional habits (coarse boxes, after BeamNG.Earth's region_style) ────────

// (asphalt shingles on most American houses: five in eight; slate, slate tiles and wood shakes the rest)
const US_SHINGLE = ['roofShingle', [0, 1, 1, 3, 6, 6, 7]]; const US_SHINGLE_WARM = ['roofShingle', [2, 4, 5, 5]];
const US_ROOFS = [US_SHINGLE, US_SHINGLE, US_SHINGLE, US_SHINGLE_WARM, US_SHINGLE_WARM, ['roofSlate', [0, 1, 2, 3]], ['roofSlateTiles', [1, 2]], ['roofWood', [0, 1, 2]]];
const CLAY = ['roofSlate', [4, 5, 6]];
const CLAY_ROUND = ['roofRounded', [0, 1]];
const CLAY_TILE = ['roofItaly', [0, 1]];
const OCHRE = ['roofOchre', [0, 1]];
const DARK = ['roofSlate', [7, 8, 9]];
const DARK_TILE = ['roofSlateTiles', [0, 1, 2]];
const TIN = ['roofTin', [0, 1, 2, 3]];
const REGIONS = {
  us_east: { brick: 0.75, walls: [['siding', 0.75], ['brick', 0.25]], hipped: 0.4, roofs: US_ROOFS, pitch: 32, entrance: 'veranda', chimney: 0.6, tanks: true },
  us_south: { brick: 0.35, walls: [['siding', 0.75], ['brick', 0.25]], hipped: 0.4, roofs: US_ROOFS, pitch: 30, entrance: 'veranda', chimney: 0.3 },
  us_plains: { brick: 0.15, walls: [['siding', 0.8], ['brick', 0.2]], hipped: 0.4, roofs: US_ROOFS, pitch: 30, entrance: 'veranda', chimney: 0.45 },
  us_west: { brick: 0.15, walls: [['stucco', 0.65], ['siding', 0.25], ['brick', 0.1]], hipped: 0.5, roofs: [...US_ROOFS, CLAY_ROUND, CLAY_TILE], pitch: 24, entrance: 'veranda', chimney: 0.2 },
  alpine: { brick: 0.05, walls: [['siding', 0.45], ['stucco', 0.55]], hipped: 0.15, roofs: [DARK, DARK_TILE, ['roofSlate', [9, 5]], ['roofWood', [0, 1]]], pitch: 24, entrance: 'hood', chimney: 0.65 },
  europe_north: { brick: 0.5, walls: [['brick', 0.45], ['stucco', 0.55]], hipped: 0.3, roofs: [CLAY, CLAY_TILE, DARK, DARK_TILE], pitch: 42, entrance: 'hood', chimney: 0.7 },
  nordic: { brick: 0.12, walls: [['siding', 0.65], ['stucco', 0.35]], hipped: 0.2, roofs: [DARK, DARK_TILE, CLAY, TIN], pitch: 35, entrance: 'hood', chimney: 0.55 },
  mediterranean: { brick: 0.08, walls: [['stucco', 0.85], ['stone', 0.15]], hipped: 0.5, roofs: [CLAY, CLAY_ROUND, CLAY_TILE, OCHRE], pitch: 22, entrance: 'steps', chimney: 0.2 },
  latin_america: { brick: 0.15, walls: [['stucco', 0.8], ['brick', 0.2]], hipped: 0.3, roofs: [CLAY, CLAY_ROUND, CLAY_TILE, ['roofMetal', [0, 1]], TIN], pitch: 20, entrance: 'steps', chimney: 0.08 },
  east_asia: { brick: 0.1, walls: [['stucco', 0.6], ['panel', 0.4]], hipped: 0.5, roofs: [DARK, DARK_TILE, ['roofMetal', [0, 4]]], pitch: 25, entrance: 'steps', chimney: 0.08 },
  oceania: { brick: 0.35, walls: [['brick', 0.4], ['siding', 0.3], ['stucco', 0.3]], hipped: 0.7, roofs: [['roofMetal', [0, 1, 4]], TIN, CLAY, CLAY_TILE], pitch: 24, entrance: 'veranda', chimney: 0.3 },
  cool: { brick: 0.3, walls: [['siding', 0.5], ['brick', 0.3], ['stucco', 0.2]], hipped: 0.3, roofs: [DARK, DARK_TILE, ['roofMetal', [0, 1]], TIN], pitch: 35, entrance: 'hood', chimney: 0.55 },
  warm: { brick: 0.15, walls: [['stucco', 0.8], ['brick', 0.2]], hipped: 0.4, roofs: [CLAY, CLAY_ROUND, OCHRE, ['roofMetal', [0, 1, 3]], TIN], pitch: 22, entrance: 'steps', chimney: 0.12 },
};

// ── Houses that differ (refs/output/buildings-plan.md, step 1) ─────────────────
// A street of houses in one pale colour, one window and one roof angle read as copies. Per region: the colours
// houses are painted there ([tint, share]; the tint multiplies a pale siding texture), how many houses have
// shutters and in which colours, and the trim's colours (fascia boards, soffits). Each house picks from its own
// seed, so an export of the same map gives the same street; a mapped colour, shape or angle always wins.
const US_HOUSE_COLOURS = [
  [[0.97, 0.97, 0.95], 0.24], [[0.95, 0.92, 0.82], 0.12], [[0.86, 0.84, 0.78], 0.09], [[0.72, 0.75, 0.78], 0.08],   // white, cream, greige, light grey
  [[0.52, 0.6, 0.7], 0.07], [[0.3, 0.38, 0.5], 0.06], [[0.62, 0.7, 0.6], 0.07], [[0.42, 0.5, 0.42], 0.04],          // blue, navy, sage, green
  [[0.6, 0.24, 0.2], 0.06], [[0.93, 0.86, 0.6], 0.07], [[0.72, 0.6, 0.46], 0.05], [[0.38, 0.4, 0.44], 0.05],        // barn red, yellow, tan, charcoal
];
const NORDIC_HOUSE_COLOURS = [
  [[0.56, 0.2, 0.16], 0.32], [[0.92, 0.8, 0.46], 0.18], [[0.96, 0.96, 0.94], 0.22], [[0.62, 0.66, 0.7], 0.1],      // Falu red, ochre yellow, white, grey
  [[0.36, 0.44, 0.52], 0.08], [[0.3, 0.3, 0.3], 0.06], [[0.5, 0.58, 0.48], 0.04],
];
const ALPINE_HOUSE_COLOURS = [[[0.62, 0.46, 0.32], 0.4], [[0.48, 0.34, 0.24], 0.3], [[0.8, 0.66, 0.48], 0.2], [[0.36, 0.28, 0.22], 0.1]];   // timber
const DARK_SHUTTERS = [[0.12, 0.13, 0.14], [0.14, 0.26, 0.18], [0.14, 0.2, 0.34], [0.45, 0.14, 0.12], [0.3, 0.31, 0.33], [0.95, 0.95, 0.93]];
const WOOD_SHUTTERS = [[0.2, 0.36, 0.24], [0.42, 0.28, 0.18], [0.3, 0.4, 0.5], [0.5, 0.18, 0.14], [0.55, 0.44, 0.3], [0.78, 0.8, 0.76]];
const TRIM_COLOURS = [[[0.96, 0.96, 0.94], 0.56], [[0.95, 0.92, 0.84], 0.16], [[0.8, 0.8, 0.8], 0.09], [[0.32, 0.33, 0.35], 0.08], [[0.4, 0.3, 0.22], 0.07], [[0.2, 0.3, 0.24], 0.04]];
const HOUSE_HABITS = {
  us_east: { colours: US_HOUSE_COLOURS, shutters: 0.4, shutterColours: DARK_SHUTTERS },
  us_south: { colours: US_HOUSE_COLOURS, shutters: 0.4, shutterColours: DARK_SHUTTERS },
  us_plains: { colours: US_HOUSE_COLOURS, shutters: 0.25, shutterColours: DARK_SHUTTERS },
  us_west: { colours: US_HOUSE_COLOURS, shutters: 0.15, shutterColours: DARK_SHUTTERS },
  oceania: { colours: US_HOUSE_COLOURS, shutters: 0.05, shutterColours: DARK_SHUTTERS },
  cool: { colours: US_HOUSE_COLOURS, shutters: 0.1, shutterColours: DARK_SHUTTERS },
  nordic: { colours: NORDIC_HOUSE_COLOURS, shutters: 0.03, shutterColours: WOOD_SHUTTERS },
  alpine: { colours: ALPINE_HOUSE_COLOURS, shutters: 0.5, shutterColours: WOOD_SHUTTERS },
  europe_north: { shutters: 0.12, shutterColours: WOOD_SHUTTERS },
  mediterranean: { shutters: 0.55, shutterColours: WOOD_SHUTTERS },
  latin_america: { shutters: 0.1, shutterColours: WOOD_SHUTTERS },
  warm: { shutters: 0.1, shutterColours: WOOD_SHUTTERS },
  east_asia: { shutters: 0.02, shutterColours: WOOD_SHUTTERS },
};
for (const [name, habits] of Object.entries(HOUSE_HABITS)) REGIONS[name].house = habits;
const PITCH_VARY_DEG = 7;       // a house's roof angle, either side of its region's
const HOUSE_BAY_RANGE_M = [2.9, 4.0];
const HOUSE_WINDOW_SIZES = [[0.9, 1.5], [1.05, 1.75], [1.05, 1.6], [1.2, 1.75], [0.85, 1.75]];   // width, height
const PAIRED_WINDOWS_SHARE = 0.22;
const SHUTTER_W_SHARE = 0.42;   // a shutter's width, of its window's
/** How one house's windows, shutters and trim are, from its seed. */
function houseLook(style, r) {
  const habits = style.house || {};
  const [w, h] = pick(HOUSE_WINDOW_SIZES, r('winSize'));
  return {
    bay: HOUSE_BAY_RANGE_M[0] + (HOUSE_BAY_RANGE_M[1] - HOUSE_BAY_RANGE_M[0]) * r('winBay'),
    winW: w, winH: h,
    paired: r('winPair') < PAIRED_WINDOWS_SHARE,
    shutterTint: r('shutters') < (habits.shutters ?? 0.1) ? pick(habits.shutterColours || DARK_SHUTTERS, r('shutterTint')) : null,
    trimTint: pickShare(TRIM_COLOURS, r('trim')),
    // (with the texture pack's window sheet: the house's window style, a picture window, lower windows upstairs)
    winStyle: pickShare(SHEET_STYLE_SHARES, r('winStyle')), picture: r('winPicture') < PICTURE_WINDOW_SHARE, smallUpper: r('winUpper') < SMALL_UPPER_SHARE,
  };
}

const REGION_NAMES = new Map(Object.entries(REGIONS).map(([name, style]) => [style, name]));   // style -> its name
export function regionStyle(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return REGIONS.us_east;
  if (lat >= 24 && lat <= 72 && lon >= -170 && lon <= -52) {
    if (lon < -100) return REGIONS.us_west;
    if (lon <= -95) return REGIONS.us_plains;
    return lat > 36 ? REGIONS.us_east : REGIONS.us_south;
  }
  if (lat >= -56 && lat < 24 && lon >= -120 && lon <= -30) return REGIONS.latin_america;
  if (lat >= 45.4 && lat <= 48 && lon >= 5.8 && lon <= 16.5) return REGIONS.alpine;
  if (lat >= 56 && lat <= 72 && lon >= 4.5 && lon <= 32) return REGIONS.nordic;
  if (lat >= 46 && lat <= 72 && lon >= -11 && lon <= 32) return REGIONS.europe_north;
  if (lat >= 30 && lat < 46 && lon >= -10 && lon <= 40) return REGIONS.mediterranean;
  if (lat >= 20 && lat <= 46 && lon >= 100 && lon <= 146) return REGIONS.east_asia;
  if (lat >= -50 && lat <= -10 && lon >= 110 && lon <= 180) return REGIONS.oceania;
  return Math.abs(lat) >= 50 ? REGIONS.cool : REGIONS.warm;
}

// ── Colours (vertex tints over the textures) ────────────────────────────────

const WALL_TINTS = {
  facade: [[1, 1, 1], [1, 0.93, 0.8], [0.92, 0.82, 0.68], [0.8, 0.82, 0.84]],
  siding: [[0.96, 0.95, 0.92], [0.9, 0.86, 0.76], [0.78, 0.84, 0.9], [0.95, 0.92, 0.74], [0.78, 0.84, 0.74], [0.82, 0.78, 0.72], [0.7, 0.72, 0.75]],
  stucco: [[1, 0.97, 0.9], [0.96, 0.88, 0.74], [0.93, 0.8, 0.68], [0.98, 0.95, 0.88], [0.88, 0.84, 0.78]],
  brick: [[1, 1, 1], [0.78, 0.72, 0.7], [1, 0.92, 0.8]],
  stone: [[1, 1, 1], [0.92, 0.88, 0.8]],
  metalwall: [[0.85, 0.86, 0.88], [0.7, 0.72, 0.75], [0.62, 0.68, 0.74], [0.9, 0.88, 0.82]],
  panel: [[1, 1, 1], [1, 0.95, 0.86], [0.85, 0.85, 0.85]],
  shop: [[1, 1, 1]],
  office: [[1, 1, 1]],
};
// Each family's alternatives (a building picks one: the same family, a
// different texture), with their shares
const WALL_VARIANTS = {
  siding: [['siding', 0.45], ['cladding', 0.35], ['claddingOld', 0.2]],
  brick: [['brick', 0.3], ['brickEca', 0.3], ['brickDark', 0.15], ['brickPainted', 0.15], ['brickWhite', 0.1]],
  stucco: [['stucco', 0.45], ['plaster', 0.3], ['rendered', 0.25]],
  stone: [['stone', 0.35], ['stoneClean', 0.25], ['stoneFacade', 0.2], ['stoneMixed', 0.2]],
  panel: [['panel', 0.45], ['blockwall', 0.3], ['concrete', 0.25]],
  metalwall: [['metalwall', 0.55], ['metalWhite', 0.45]],
};
Object.assign(WALL_TINTS, {
  cladding: WALL_TINTS.siding,
  claddingOld: [[1, 1, 1], [0.92, 0.88, 0.8], [0.85, 0.8, 0.74]],
  brickEca: [[1, 1, 1], [0.92, 0.88, 0.84], [1, 0.95, 0.88]],
  brickDark: [[1, 1, 1], [0.92, 0.9, 0.88]],
  brickPainted: [[1, 1, 1], [0.95, 0.9, 0.8], [0.8, 0.85, 0.9], [0.9, 0.8, 0.72], [0.75, 0.8, 0.72], [0.62, 0.64, 0.68]],
  brickWhite: [[1, 1, 1], [0.96, 0.94, 0.9]],
  plaster: WALL_TINTS.stucco,
  rendered: [...WALL_TINTS.stucco, [0.85, 0.86, 0.88], [0.78, 0.8, 0.82]],
  stoneClean: [[1, 1, 1], [0.95, 0.92, 0.86]],
  stoneFacade: [[1, 1, 1], [0.95, 0.92, 0.86]],
  stoneMixed: [[1, 1, 1], [0.92, 0.9, 0.86]],
  blockwall: [[1, 1, 1], [0.95, 0.93, 0.88], [0.85, 0.85, 0.85], [0.9, 0.86, 0.78]],
  concrete: [[1, 1, 1], [0.9, 0.9, 0.9]],
  metalWhite: WALL_TINTS.metalwall,
  glass: [[1, 1, 1]],
});
const ROOF_TINTS = {
  roofFlat: [[0.85, 0.85, 0.85], [0.62, 0.62, 0.64], [0.95, 0.93, 0.88], [0.45, 0.45, 0.46], [0.75, 0.7, 0.64]],
  roofSlate: [[1, 1, 1], [0.8, 0.66, 0.56], [0.76, 0.8, 0.9], [0.62, 0.62, 0.62], [0.95, 0.52, 0.36], [0.78, 0.4, 0.3], [1, 0.66, 0.46], [0.42, 0.43, 0.46], [0.3, 0.31, 0.33], [0.48, 0.38, 0.32]],
  // (asphalt shingles as they are sold: greys, charcoal, browns, a blue-grey and a green-grey. The texture is light,
  // so the tints are dark: at 0.6 and up, and with the old salmon and brick red, roofs read pale and painted)
  roofShingle: [[0.52, 0.52, 0.52], [0.36, 0.36, 0.38], [0.46, 0.38, 0.31], [0.42, 0.46, 0.5], [0.48, 0.33, 0.27], [0.34, 0.27, 0.23], [0.27, 0.28, 0.3], [0.36, 0.4, 0.36]],
  roofMetal: [[0.85, 0.86, 0.88], [0.55, 0.57, 0.6], [0.45, 0.58, 0.48], [0.62, 0.3, 0.26], [0.4, 0.42, 0.48]],
  roofRounded: [[1, 1, 1], [0.9, 0.8, 0.72]],
  roofItaly: [[1, 1, 1], [0.92, 0.85, 0.78]],
  roofOchre: [[1, 1, 1], [0.9, 0.85, 0.8]],
  roofSlateTiles: [[1, 1, 1], [0.8, 0.82, 0.86], [0.65, 0.66, 0.7]],
  roofWood: [[0.62, 0.52, 0.42], [0.55, 0.5, 0.46], [0.48, 0.4, 0.33]],   // (weathered shakes: the texture is white boards)
  roofTin: [[1, 1, 1], [0.75, 0.78, 0.8], [0.62, 0.3, 0.26], [0.45, 0.58, 0.48]],
  glass: [[1, 1, 1]],
  concrete: [[0.6, 0.58, 0.54], [0.5, 0.48, 0.45]],
};
const JITTER = 0.06;

const NAMED_COLOURS = {
  white: [0.98, 0.98, 0.98], black: [0.3, 0.3, 0.3], grey: [0.6, 0.6, 0.6], gray: [0.6, 0.6, 0.6],
  red: [0.75, 0.35, 0.3], brown: [0.55, 0.42, 0.32], beige: [0.92, 0.86, 0.72], yellow: [0.98, 0.92, 0.6],
  orange: [0.95, 0.7, 0.45], green: [0.7, 0.82, 0.68], blue: [0.7, 0.78, 0.9], pink: [0.95, 0.8, 0.82],
  cream: [1, 0.95, 0.82], tan: [0.86, 0.76, 0.6],
};

function parseColour(value) {
  if (!value) return null;
  const v = String(value).trim().toLowerCase();
  if (NAMED_COLOURS[v]) return NAMED_COLOURS[v];
  const m = /^#?([0-9a-f]{6})$/.exec(v);
  if (!m) return null;
  const n = Number.parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// ── Footprint helpers ────────────────────────────────────────────────────────

const signedArea = (ring) => {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[(i + 1) % ring.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
};

function cleanRing(points) {
  const out = [];
  for (const p of points) {
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    const prev = out[out.length - 1];
    if (prev && fastHypot(p[0] - prev[0], p[1] - prev[1]) < 0.05) continue;
    out.push(p);
  }
  while (out.length > 1 && fastHypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 0.05) out.pop();
  return out;
}

function convexHull(points) {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** Minimum-area oriented box: { cx, cy, ux, uy (long axis), length, width }. */
export function orientedBox(ring) {
  const hull = convexHull(ring);
  let best = null;
  for (let i = 0; i < hull.length; i++) {
    const [ax, ay] = hull[i];
    const [bx, by] = hull[(i + 1) % hull.length];
    const len = fastHypot(bx - ax, by - ay);
    if (len < 1e-6) continue;
    const ux = (bx - ax) / len;
    const uy = (by - ay) / len;
    let minU = Infinity; let maxU = -Infinity; let minV = Infinity; let maxV = -Infinity;
    for (const [x, y] of hull) {
      const u = x * ux + y * uy;
      const v = -x * uy + y * ux;
      minU = Math.min(minU, u); maxU = Math.max(maxU, u);
      minV = Math.min(minV, v); maxV = Math.max(maxV, v);
    }
    const area = (maxU - minU) * (maxV - minV);
    if (!best || area < best.area) {
      const cu = (minU + maxU) / 2;
      const cv = (minV + maxV) / 2;
      best = { area, cx: cu * ux - cv * uy, cy: cu * uy + cv * ux, ux, uy, du: maxU - minU, dv: maxV - minV };
    }
  }
  if (!best) return null;
  // long axis first
  if (best.dv > best.du) {
    return { cx: best.cx, cy: best.cy, ux: -best.uy, uy: best.ux, length: best.dv, width: best.du, area: best.area };
  }
  return { cx: best.cx, cy: best.cy, ux: best.ux, uy: best.uy, length: best.du, width: best.dv, area: best.area };
}

// ── Building plan (height, floors, look) ─────────────────────────────────────

const HOUSE_CLASSES = new Set(['house', 'detached', 'semidetached_house', 'bungalow', 'residential', 'farm', 'cabin', 'static_caravan', 'terrace', 'duplex']);
const SHED_CLASSES = new Set(['shed', 'garage', 'garages', 'carport', 'roof', 'hut', 'barn', 'farm_auxiliary', 'greenhouse', 'service', 'storage_tank', 'kiosk', 'toilets']);
const INDUSTRIAL_CLASSES = new Set(['industrial', 'warehouse', 'manufacture', 'factory', 'hangar']);
const SHOP_CLASSES = new Set(['retail', 'commercial', 'supermarket', 'kiosk', 'office', 'hotel', 'civic', 'restaurant']);
const BIG_BOX_CLASSES = new Set(['retail', 'commercial', 'supermarket']);

function parseMeters(value) {
  if (value === undefined || value === null) return NaN;
  const raw = String(value).trim().toLowerCase();
  if (!raw) return NaN;
  const n = Number.parseFloat(raw.replace(/[a-z' ]+$/, ''));
  if (!Number.isFinite(n) || n <= 0) return NaN;
  return /ft|'/.test(raw) ? n * 0.3048 : n;
}

const FORT_CLASSES = new Set(['castle', 'fort', 'fortress', 'citadel']);
// castles in name only: palaces, manors, stately homes, chateaux
const PALACE_CASTLES = new Set(['palace', 'stately', 'manor', 'chateau', 'château', 'schloss']);
// star forts and artillery forts (low walls, sentry boxes on the bastions),
// as against a castle (tall walls, crenellations, round corner towers)
const FORTRESS_TYPES = new Set(['fortress', 'fort', 'citadel', 'kremlin', 'shiro']);
const FORT_WORKS = /\b(ravelin|bastion|redoubt|lunette|demi-?lune|hornwork|crownwork|casemate|blockhouse|curtain wall)s?\b/i;

/**
 * A castle or fort from its tags: 'fortress' (an artillery or star fort),
 * 'castle', or null (not one, or a palace called a castle).
 */
export function fortKind(tags = {}) {
  const type = String(tags.castle_type || '').toLowerCase().split(/[;,]/)[0].trim();
  const hist = String(tags.historic || '').toLowerCase();
  const cls = String(tags.building || '').toLowerCase();
  // (a fort's outworks mapped as historic buildings by their name: a ravelin, a bastion, a redoubt)
  if (hist && !FORT_CLASSES.has(hist) && FORT_WORKS.test(String(tags.name || ''))) return 'fortress';
  if (!(FORT_CLASSES.has(hist) || FORT_CLASSES.has(cls) || type)) return null;
  if (PALACE_CASTLES.has(type)) return null;
  if (FORTRESS_TYPES.has(type) || hist === 'fort' || cls === 'fort' || cls === 'fortress' || cls === 'citadel') return 'fortress';
  return 'castle';
}

/**
 * How one footprint is built. Pure; deterministic per footprint (seed).
 * Returns { kind, floors, floorH, roof, pitch, wall, band, shopFloor, office,
 *           wallTint, roofMat, roofTint, windows }.
 */
// (as services/dams.js paints a dam's faces: MASONRY and WEATHERED there)
const DAM_WALL_TINT = { stone: [0.72, 0.7, 0.66], concrete: [0.62, 0.61, 0.59] };
export function planBuilding(tags = {}, { area, seed, lat, lon, rectFill, levelsHint = null, partOfDam = null, aspect = 2, multiRoof = false }) {
  const cls = String(tags.building || tags['building:part'] || 'yes').toLowerCase();
  const style = regionStyle(lat, lon);
  const r = (k) => hash01(seed, k);
  const material = String(tags['building:material'] || tags.material || '').toLowerCase();

  let kind = 'block';
  if (SHED_CLASSES.has(cls) || (cls === 'yes' && area < 40)) kind = 'shed';
  else if (INDUSTRIAL_CLASSES.has(cls) || (BIG_BOX_CLASSES.has(cls) && area > 2500)) kind = 'industrial';
  else if (HOUSE_CLASSES.has(cls) || (cls === 'yes' && area < 220)) kind = 'house';
  // (a part of a building mapped in parts, services/buildingParts.js: its kind is its building's, whatever its own
  // size: a 20 m2 glass bay on an apartment block is no shed, and glass is a block's curtain wall)
  if (tags['mapng:part']) kind = material === 'glass' ? 'block' : (HOUSE_CLASSES.has(cls) ? 'house' : 'block');
  const hasShop = !!(tags.shop || (tags.amenity && ['restaurant', 'cafe', 'bank', 'pharmacy', 'fast_food', 'bar', 'pub'].includes(tags.amenity)));
  const isOffice = cls === 'office' || !!tags.office;

  let floorH = kind === 'industrial' ? 4.5 : (SHOP_CLASSES.has(cls) || isOffice ? 3.6 : 3.0);
  const explicitH = parseMeters(tags.height);
  const roofH = parseMeters(tags['roof:height']);
  const levels = Number.parseFloat(tags['building:levels'] ?? tags.levels);
  let floors;
  let heightSource = tags['mapng:height_source'] === 'overture' || tags['mapng:source'] === 'overture' ? 'overture' : 'tagged';
  if (Number.isFinite(levels) && levels > 0) floors = Math.round(levels);
  else if (Number.isFinite(explicitH)) floors = Math.max(1, Math.round((explicitH - (Number.isFinite(roofH) ? roofH : 0)) / floorH));
  else if (kind === 'shed' || kind === 'industrial') { floors = 1; heightSource = 'estimated'; }
  // the street's own heights: the median of the tagged buildings of its kind
  // around it (BeamNG.Earth's #461: predicted floors too few, every street
  // alike), a floor either way now and then
  else if (Number.isFinite(levelsHint) && levelsHint >= 1) {
    const j = r('hintJitter');
    // (houses spread more: a street of them all at its median height read as one box repeated)
    const [lo, hi] = kind === 'house' ? [0.3, 0.75] : [0.2, 0.8];
    floors = Math.max(1, levelsHint + (j < lo ? -1 : j > hi ? 1 : 0));
    heightSource = 'neighbours';
  }
  else if (kind === 'house') floors = r('floors') < (area < 90 ? 0.75 : 0.35) ? 1 : 2;
  else if (cls === 'apartments') floors = 3 + Math.floor(r('floors') * 3);
  else if (BIG_BOX_CLASSES.has(cls)) floors = 1;
  else if (area < 400) floors = 1 + Math.floor(r('floors') * 2);
  else if (area < 2000) floors = 2 + Math.floor(r('floors') * 2);
  else floors = 3 + Math.floor(r('floors') * 3);
  if (!Number.isFinite(levels) && !Number.isFinite(explicitH) && heightSource !== 'neighbours') heightSource = 'estimated';
  floors = Math.max(1, Math.min(floors, 120));
  // Industrial halls: one tall storey, a hashed height when unmapped.
  const hallH = kind === 'industrial' ? 6 + 4 * r('hall') : null;
  let eaveH = hallH && floors === 1 && !Number.isFinite(explicitH) ? hallH : floors * floorH;
  if (Number.isFinite(explicitH)) eaveH = Math.max(2.4, explicitH - (Number.isFinite(roofH) ? roofH : 0));
  // A mapped height and the storeys must agree, or the top storey is drawn from the last floor line to the eaves: a
  // building mapped with 7 levels and 39.6 m had six storeys of 3 m and one of 21.6 m, its windows pulled out
  // several floors tall (the user, Cadiz Street, 2026-11-30). Storeys of a believable height (2.4 to 4.6 m) are drawn
  // at their true height; taller or lower ones mean the level count is not the window rows (a tower, a hall, a
  // mezzanine), and the rows are counted from the height.
  if (Number.isFinite(explicitH) && kind !== 'industrial' && kind !== 'shed') {
    const per = eaveH / floors;
    if (per < STOREY_MIN_M || per > STOREY_MAX_M) floors = Math.max(1, Math.round(eaveH / floorH));
    floorH = eaveH / floors;
  }

  // Roof: tagged, else pitched for houses/sheds that are box-shaped enough.
  let roof = String(tags['roof:shape'] || '').toLowerCase();
  // the shapes not drawn as such, as their nearest (gambrel / saltbox barns and
  // houses are gabled; mansard and half-hipped ones hipped; domes are flat
  // roofs with a dome on top elsewhere)
  roof = { gambrel: 'gabled', saltbox: 'gabled', 'half-hipped': 'hipped', mansard: 'hipped', dome: 'flat', onion: 'flat', round: 'flat' }[roof] || roof;
  if (!['flat', 'gabled', 'hipped', 'pyramidal', 'skillion'].includes(roof)) {
    // (multiRoof: the footprint is a main body and wings, each taking a roof of its own: services/roofParts.js)
    roof = (kind === 'house' || (kind === 'shed' && area > 12)) && (rectFill >= RECT_FILL || multiRoof)
      ? (r('hip') < style.hipped ? 'hipped' : 'gabled')
      : 'flat';
  }
  // (a pitched roof mapped on a near-square footprint with chamfered corners, a tower's: kept, on its box)
  const taggedPitch = ['hipped', 'pyramidal', 'gabled'].includes(String(tags['roof:shape'] || '').toLowerCase());
  if (roof !== 'flat' && !multiRoof && rectFill < (taggedPitch ? RECT_FILL_TAGGED : RECT_FILL)) roof = 'flat';
  if (roof === 'skillion') roof = 'gabled';
  if (roof === 'pyramidal') roof = 'hipped';
  // (a mapped angle as it is; else the region's, a few degrees either way per house)
  const pitch = Number.parseFloat(tags['roof:angle'])
    || (kind === 'house' ? Math.max(14, Math.min(52, style.pitch + (2 * r('pitch') - 1) * PITCH_VARY_DEG)) : style.pitch);

  // Walls.
  let wall = null;      // a plain tileable (with laid-over windows for houses)
  let band = null;      // a window-sheet band (blocks)
  let office = false;
  if (kind === 'shed') wall = r('shed') < 0.6 ? 'siding' : 'panel';
  else if (kind === 'industrial') wall = r('ind') < 0.6 ? 'metalwall' : 'panel';
  else if (kind === 'house') {
    wall = pickShare(style.walls, r('wall'));
    // (timber siding is a low house's: three floors and up is masonry, an
    // Upper East Side walk-up stood in clapboard)
    if (wall === 'siding' && floors >= 3) wall = r('masonry') < Math.max(0.6, style.brick) ? 'brick' : 'stucco';
    if (material === 'brick') wall = 'brick';
    else if (material === 'wood') wall = 'siding';
    else if (['plaster', 'stucco', 'concrete'].includes(material)) wall = 'stucco';
    else if (['stone', 'sandstone', 'limestone'].includes(material)) wall = 'stone';
  } else {
    const glassTower = floors >= 20 || (isOffice && floors >= 7 && r('glass') < 0.45) || material === 'glass';
    if (glassTower) { office = true; band = r('ob') < 0.5 ? BAND_CURTAIN : BAND_OFFICE; } else {
      const brick = material === 'brick' || (material === '' && r('brick') < style.brick);
      band = brick ? BAND_BRICK : pick([BAND_SASH, BAND_PANEL, BAND_TALL, BAND_SASH], r('band'));
    }
  }
  // A building that stands on a dam (its powerhouse, the towers on its crest) is part of it: plain walls of the
  // dam's own material, stone or concrete, unless the map says what it is made of. As a town building it stood as
  // a white block against a masonry dam (Zapora Pilchowice's powerhouse, the lift towers on Hoover Dam's crest).
  if (partOfDam && !material) { wall = partOfDam === 'concrete' ? 'concrete' : 'stone'; band = null; office = false; }
  // window=no on a building or on one of its parts (OSM wiki, Key:window: "there are no windows on this building,
  // building:part or door"): plain walls, no window sheet, no laid-over windows, no shop floor. A windowless wing
  // mapped as a part of its own came out with the same rows of windows as the rest (thecoachtoma, 2026-12-09).
  const windowless = isWindowless(tags);
  if (windowless && !wall) {
    wall = material === 'brick' ? 'brick' : ['stone', 'sandstone', 'limestone'].includes(material) ? 'stone' : material === 'concrete' ? 'concrete' : 'stucco';
    band = null; office = false;
  }
  const shopFloor = kind === 'block' && !office && !partOfDam && !windowless && (hasShop || SHOP_CLASSES.has(cls)) && floors >= 1;
  // the family's texture for this building
  const wallFamily = wall;
  if (wall && WALL_VARIANTS[wall]) wall = pickShare(WALL_VARIANTS[wall], r('variant'));

  const wallKey = office ? 'office' : (band ? 'facade' : wall);
  const tagged = parseColour(tags['building:colour'] || tags['building:color'] || tags.colour);
  let wallTint = tagged || pick(WALL_TINTS[wallKey] || [[1, 1, 1]], r('tint'));
  // (a sided house in one of its region's house colours)
  if (!tagged && kind === 'house' && wallFamily === 'siding' && style.house?.colours) wallTint = pickShare(style.house.colours, r('houseColour'));
  // (part of a dam: the dam's own stone or concrete, in the dam's tone, not a lighter variant of it)
  if (partOfDam && !material) { wall = partOfDam === 'concrete' ? 'concrete' : 'stone'; if (!tagged) wallTint = DAM_WALL_TINT[wall]; }

  let roofMat = 'roofFlat';
  let roofTint;
  if (roof !== 'flat') {
    const [mat, idx] = kind === 'shed' && r('shedroof') < 0.5 ? pick([['roofMetal', [0, 1, 2, 3]], TIN], r('shedroofkind')) : pick(style.roofs, r('roofkind'));
    roofMat = mat;
    roofTint = ROOF_TINTS[mat][pick(idx, r('rooftint'))];
  } else if (kind === 'industrial' && r('indroof') < 0.4) {
    roofMat = 'roofMetal';
    roofTint = pick(ROOF_TINTS.roofMetal, r('rooftint'));
  } else {
    roofTint = pick(ROOF_TINTS.roofFlat, r('rooftint'));
  }
  const taggedRoof = parseColour(tags['roof:colour'] || tags['roof:color']);
  if (taggedRoof) roofTint = taggedRoof;

  // a place of worship is no block of flats: plain stone walls one tall storey
  // high, a steep gabled slate roof where its footprint takes one (its tower or
  // dome comes from buildingDetails.js); a mosque keeps a flat roof under its dome
  const worship = tags.amenity === 'place_of_worship' || ['church', 'chapel', 'cathedral', 'mosque', 'temple', 'synagogue', 'shrine'].includes(cls);
  if (worship) {
    const mosqueLike = cls === 'mosque' || String(tags.religion || '').toLowerCase() === 'muslim';
    band = null; office = false;
    // (unmistakably stone: the smooth ECA ashlar read as white boards from a street away)
    // (the lighter stones: the dark mixed stone on long low walls read as a castle's ramparts)
    wall = material === 'brick' ? 'brick' : pick(['stone', 'stoneFacade', 'stone'], r('worshipWall'));
    const guessed = !Number.isFinite(levels) && !Number.isFinite(explicitH);
    if (guessed) { floors = 1; eaveH = Math.max(6.5, Math.min(12, 5 + Math.sqrt(area) / 6)); }
    // a church's walls stand tall: an ML height (Overture's mean over a church
    // and its halls: Headingley St Columba 5.3 m) no lower than 7 m
    else if (tags['mapng:height_source'] === 'overture' || tags['mapng:source'] === 'overture') eaveH = Math.max(eaveH, 7);
    // (multiRoof: the caller has a roof for a footprint that is not one rectangle: a nave with cross gables over
    // its transepts, or a roof from the straight skeleton)
    if (!mosqueLike && (rectFill >= 0.72 || multiRoof) && !['flat', 'hipped'].includes(String(tags['roof:shape'] || '').toLowerCase())) roof = 'gabled';
    else if (mosqueLike) roof = 'flat';
    if (roof === 'gabled') {
      roofMat = 'roofSlate';
      roofTint = taggedRoof || ROOF_TINTS.roofSlate[pick([7, 8, 9], r('worshipRoof'))];
    }
  }
  // a castle or fort is no office block: bare stone walls, no windows, a flat
  // stone top behind battlements (buildingDetails.js: merlons, corner towers
  // or sentry boxes, a gate); a palace or manor called a castle keeps the
  // ordinary look
  const fort = fortKind(tags);
  if (fort) {
    band = null; office = false; kind = 'block';
    wall = material === 'brick' ? 'brickDark' : (fort === 'fortress' ? 'stoneMixed' : pick(['stone', 'stoneMixed', 'stoneClean'], r('fortWall')));
    // (the wall walk paved flat: the rubble stone on the floor read as a rock field)
    roof = 'flat'; roofMat = 'concrete';
    roofTint = [0.6, 0.58, 0.54];
    // (a level count is a fort's casemates or a castle's halls, not office floors: the walls stand tall)
    if (!Number.isFinite(explicitH)) eaveH = Math.min(18, Math.max(fort === 'fortress' ? 8 : 10, floors * 3.6));
  }
  const fortTint = fort ? (tagged || pick(fort === 'fortress' ? [[0.96, 0.94, 0.9], [0.9, 0.89, 0.86]] : [[0.92, 0.9, 0.85], [0.84, 0.82, 0.78], [1, 0.97, 0.9]], r('fortTint'))) : null;
  // (a near-square church or chapel: a hipped roof, as square ones are; a 45 degree gable on a 24 m square stood a
  // 12 m blank triangle over its walls and hid its tower: coverage level, 2026-11-24)
  if (worship && roof === 'gabled' && aspect < WORSHIP_SQUARE_ASPECT && !String(tags['roof:shape'] || '')) roof = 'hipped';
  const worshipPitch = worship && roof === 'gabled' ? 45 : worship && roof === 'hipped' ? 35 : null;
  const worshipTint = worship ? (tagged || pick([[1, 0.96, 0.9], [0.96, 0.92, 0.84], [0.92, 0.9, 0.86]], r('worshipTint'))) : null;
  const jitter = 1 + JITTER * (2 * r('jit') - 1);
  const shade = (c) => c.map((v) => Math.max(0, Math.min(1, v * jitter)));
  const plan = {
    kind, cls, floors, floorH, eaveH, roof, pitch: worshipPitch ?? pitch, wall, wallFamily: worship || fort ? wall : wallFamily, band, office, shopFloor: shopFloor && !worship && !fort, heightSource, fort,
    entrance: style.entrance || 'steps', chimneyShare: style.chimney ?? 0.3, tanks: !!style.tanks,
    wallTint: shade(fortTint || worshipTint || wallTint), roofMat, roofTint: shade(roofTint),
    windows: kind === 'house' && !fort && !windowless, windowless,
    look: kind === 'house' ? houseLook(style, r) : null,
  };
  // (a roof mapped as a part of a building, building:part=roof: a plain slab, no windows round its edge)
  if (tags['mapng:part'] === 'roof') {
    // (as thick as mapped: a building's walls are never under 2.4 m, and a canopy came out a 2.4 m block in the air)
    return { ...plan, bare: true, kind: 'shed', floors: 1, eaveH: Math.max(0.15, Number.isFinite(explicitH) ? explicitH : 0.4), floorH: Math.max(0.15, Number.isFinite(explicitH) ? explicitH : 0.4), wall: 'concrete', wallFamily: 'concrete', band: null, office: false, shopFloor: false, windows: false, look: null,
      roof: 'flat', roofMat: 'concrete', roofTint: shade(taggedRoof || [0.72, 0.72, 0.72]), wallTint: shade(tagged || [0.82, 0.82, 0.8]) };
  }
  if (worship || fort) return plan;
  const special = specialClassLook(plan, tags, { cls, r, explicitH, levels, rectFill, tagged, taggedRoof, shade });
  if (special) return special;
  return useLook(plan, tags, { style, r, rectFill, area, tagged, taggedRoof, shade, guessedHeight: !Number.isFinite(levels) && !Number.isFinite(explicitH) });
}

const WORSHIP_SQUARE_ASPECT = 1.3;
const STOREY_MIN_M = 2.4; const STOREY_MAX_M = 4.6;   // a storey's height that is believable as mapped
// Shipping containers' usual colours (rust red, blue, green, orange, grey, white)
const CONTAINER_TINTS = [[0.62, 0.18, 0.12], [0.12, 0.3, 0.55], [0.2, 0.42, 0.25], [0.8, 0.45, 0.1], [0.55, 0.56, 0.58], [0.85, 0.85, 0.82]];
const CONTAINER_H_M = 2.6;
/**
 * Building classes with a look of their own (coverage level, 2026-11-24: they looked like something else):
 * a greenhouse of glass (walls and roof, one storey), a shipping container of corrugated metal in a container colour
 * (2.6 m a level, flat), ruins as low weathered stone walls with no windows. Returns the plan changed, or null.
 */
function specialClassLook(plan, tags, { cls, r, explicitH, levels, rectFill, tagged, taggedRoof, shade }) {
  const ruins = cls === 'ruins' || String(tags.ruins || '').toLowerCase() === 'yes' || String(tags.historic || '').toLowerCase() === 'ruins';
  if (cls === 'greenhouse') {
    const eaveH = Number.isFinite(explicitH) ? Math.max(2.2, explicitH - 1) : 2.8;
    return { ...plan, bare: true, kind: 'shed', floors: 1, eaveH, wall: 'glass', wallFamily: 'glass', band: null, office: false, shopFloor: false, windows: false,
      roof: rectFill >= RECT_FILL ? 'gabled' : 'flat', pitch: 25, roofMat: 'glass', wallTint: [1, 1, 1], roofTint: [1, 1, 1] };
  }
  if (cls === 'container') {
    const n = Number.isFinite(levels) && levels > 0 ? Math.round(levels) : 1;
    const tint = tagged || pick(CONTAINER_TINTS, r('container'));
    return { ...plan, bare: true, kind: 'shed', floors: n, floorH: CONTAINER_H_M, eaveH: Number.isFinite(explicitH) ? explicitH : n * CONTAINER_H_M,
      wall: 'metalWhite', wallFamily: 'metalwall', band: null, office: false, shopFloor: false, windows: false,
      roof: 'flat', roofMat: 'roofMetal', wallTint: shade(tint), roofTint: shade(taggedRoof || tint) };
  }
  if (ruins) {
    const eaveH = Number.isFinite(explicitH) ? Math.min(explicitH, 6) : 2 + 2.5 * r('ruin');
    return { ...plan, bare: true, kind: 'block', floors: 1, eaveH, wall: 'stoneMixed', wallFamily: 'stone', band: null, office: false, shopFloor: false, windows: false,
      roof: 'flat', roofMat: 'concrete', wallTint: shade(tagged || [0.86, 0.84, 0.8]), roofTint: shade([0.5, 0.48, 0.45]) };
  }
  return null;
}

// ── What a building is used for: its own look ────────────────────────────────

const RESTAURANT_AWNINGS = [[0.55, 0.1, 0.09], [0.13, 0.3, 0.18], [0.1, 0.15, 0.32], [0.38, 0.07, 0.12], [0.12, 0.12, 0.13]];
const CAFE_AWNINGS = [[0.72, 0.33, 0.2], [0.93, 0.88, 0.76], [0.08, 0.36, 0.38], [0.13, 0.3, 0.18], [0.55, 0.1, 0.09]];
const FAST_FOOD_AWNINGS = [[0.7, 0.08, 0.06], [0.85, 0.55, 0.08], [0.1, 0.3, 0.55]];
// (one business along its whole front: one colour, long bays)
const USE_SHOPFRONTS = {
  restaurant: { awningShare: 1, awnings: RESTAURANT_AWNINGS, bay: [6, 10], one: true },
  cafe: { awningShare: 1, awnings: CAFE_AWNINGS, bay: [5, 8], one: true },
  fast_food: { awningShare: 1, awnings: FAST_FOOD_AWNINGS, bay: [6, 10], one: true },
  pub: { awningShare: 0, fascias: PUB_FASCIAS, bay: [8, 14], one: true },
  bar: { awningShare: 0.25, awnings: RESTAURANT_AWNINGS, fascias: PUB_FASCIAS, bay: [8, 14], one: true },
};
const HOTEL_SIGN_MIN_FLOORS = 3;
const HOTEL_ANNEX_M2 = 400;

/**
 * A used building's front (the wall facing the nearest street): a hotel's
 * canopy, flags and rooftop sign, a pub's hanging sign, a café's sign; a
 * string course over the ground floor of hotels and historic buildings.
 * Returns { counts, props: [{ shape, x, y, z, yaw }] } (props: TSStatics,
 * PROP_SHAPES keys, yaw facing the street).
 */
function useDetails(m, builder, { plan, ring, base, eave, flat, streets, crossings, passages, rnd, lat, lon, entranceHere = true }) {
  const counts = {};
  const props = [];
  const bumpC = (k) => { counts[k] = (counts[k] || 0) + 1; };
  // the front: the nearest street's wall, a longer one when about as near
  let front = -1; let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]; const b = ring[(i + 1) % ring.length];
    const L = fastHypot(b[0] - a[0], b[1] - a[1]);
    if (L < 4) continue;
    const d = streets.facing(a, b);
    if (d === null) continue;
    if (crossings.length && passageOpenings(a, b, passages).length) continue;
    const score = d - Math.min(L, 30) * 0.15;
    if (score < best) { best = score; front = i; }
  }
  if ((plan.use === 'hotel' || plan.historic) && plan.floors >= 2) {
    stringCourse(m, ring, base + plan.floorH, plan.wall || 'stucco', plan.wallTint.map((v) => Math.min(1, v * 1.08)));
    bumpC('courses');
  }
  if (front < 0) return { counts, props };
  const a = ring[front]; const b = ring[(front + 1) % ring.length];
  const L = fastHypot(b[0] - a[0], b[1] - a[1]);
  const d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; const out = [d[1], -d[0]];
  const facingYaw = Math.atan2(out[1], out[0]);
  const at = (t, k) => [a[0] + d[0] * t + out[0] * k, a[1] + d[1] * t + out[1] * k];
  if ((plan.use === 'hotel' || plan.use === 'motel') && entranceHere) {
    const room = streets.clearance ? streets.clearance(a, b, L / 2 - Math.min(4.5, L * 0.3), L / 2 + Math.min(4.5, L * 0.3)) : Infinity;
    const canopy = plan.use === 'hotel' ? hotelCanopy(m, a, b, base, CANOPY_COLOURS[Math.floor(rnd('canopy') * CANOPY_COLOURS.length)], { room }) : null;
    if (canopy) bumpC('hotelCanopies');
    // flags over the entrance (the US's, on its brackets) in the Americas
    if (canopy && plan.floors >= 2 && lon < -30 && lon > -170 && lat > 15) {
      for (const sgn of [-1, 1]) {
        const p = at(L / 2 + sgn * (canopy.half + 1.2), 0.05);
        props.push({ shape: 'flagWall', x: p[0], y: p[1], z: base + plan.floorH + 0.6, yaw: facingYaw });
      }
      bumpC('hotelFlags');
    }
    // a HOTEL sign standing on the roof's front edge
    if (flat && plan.floors >= HOTEL_SIGN_MIN_FLOORS && L >= 8) {
      const p = at(L / 2, -1.2);
      props.push({ shape: 'hotelSign', x: p[0], y: p[1], z: eave + (plan.kind === 'block' && plan.floors >= 2 ? PARAPET.h : 0), yaw: facingYaw });
      bumpC('hotelSigns');
    }
  } else if (plan.use === 'pub' || plan.use === 'bar') {
    // the sign by the front's corner, over the shop floor
    if (L >= 4) {
      const t = Math.min(1.2, L * 0.2);
      hangingSign(m, at(rnd('signEnd') < 0.5 ? t : L - t, 0), d, out, base + plan.floorH + 1.0, PUB_SIGN_COLOURS[Math.floor(rnd('pubSign') * PUB_SIGN_COLOURS.length)]);
      bumpC('pubSigns');
    }
  } else if (plan.use === 'cafe' && L >= 4) {
    const p = at(L / 2, 0.04);
    props.push({ shape: 'cafeSign', x: p[0], y: p[1], z: base + plan.floorH + 0.45, yaw: facingYaw });
    bumpC('cafeSigns');
  }
  return { counts, props };
}

// (the warm regions: stucco and clay tile, Florida's and California's Spanish revival)
const WARM_STYLES = new Set([REGIONS.us_south, REGIONS.us_west, REGIONS.mediterranean, REGIONS.latin_america, REGIONS.warm]);
const HOTEL_STUCCO = [[0.98, 0.94, 0.84], [0.96, 0.88, 0.74], [0.95, 0.84, 0.74], [1, 0.98, 0.94], [0.93, 0.78, 0.66]];
const MOTEL_STUCCO = [[0.98, 0.92, 0.8], [0.86, 0.92, 0.9], [0.98, 0.86, 0.8], [0.94, 0.94, 0.86]];
const HOTEL_FLOOR_M = 3.3;
const HOTEL_MIN_FLOORS = 3;
const HOTEL_ROOF_MAX_FLOORS = 6;

/** window=no on a building or a building part: it has no windows (OSM wiki, Key:window). */
export const isWindowless = (tags) => String(tags?.window ?? '').trim().toLowerCase() === 'no';

/**
 * Hotels, motels, pubs, bars, restaurants, cafés and historic buildings
 * (buildingUses.js) set apart from the window-sheet blocks around them:
 * masonry walls with windows laid over them, their own roofs, a shop floor
 * for the bars and restaurants; their details (canopies, signs, awnings)
 * come later from plan.use.
 */
function useLook(plan, tags, { style, r, rectFill, area, tagged, taggedRoof, shade, guessedHeight }) {
  const use = buildingUse(tags);
  const historic = isHistoricBuilding(tags);
  // (mapped with no windows: its plain walls stay, whatever it is used for)
  if ((!use && !historic) || use === 'guest' || plan.office || plan.windowless || plan.kind === 'industrial' || plan.kind === 'shed') return { ...plan, historic };
  const warm = WARM_STYLES.has(style);
  const p = { ...plan, use, historic };
  // (a restaurant or hotel the size of a house is still no house)
  if (p.kind === 'house' && use) p.kind = 'block';
  const masonry = (family, tints) => {
    p.band = null;
    p.wallFamily = family;
    p.wall = pickShare(WALL_VARIANTS[family] || [[family, 1]], r('useWall'));
    p.windows = true;
    p.wallTint = shade(tagged || pick(tints || WALL_TINTS[p.wall] || [[1, 1, 1]], r('useTint')));
  };
  if (use === 'hotel') {
    if (historic) masonry(warm ? 'stucco' : 'stone', warm ? HOTEL_STUCCO : null);
    else if (warm) masonry('stucco', HOTEL_STUCCO);
    else masonry(r('hotelWall') < 0.5 ? 'brick' : 'stone');
    // (stucco a hotel's tint reads on: the grey render sheet barely takes one)
    if (p.wall === 'rendered') p.wall = 'stucco';
    // a lobby behind its canopy, not shopfronts
    p.shopFloor = false;
    p.floorH = HOTEL_FLOOR_M;
    if (guessedHeight && p.floors < HOTEL_MIN_FLOORS) p.floors = HOTEL_MIN_FLOORS;
    if (guessedHeight) p.eaveH = p.floors * p.floorH;
    // a clay-tiled hipped roof where the region builds them and the
    // footprint takes one; a flat roof behind a parapet otherwise
    if (warm && rectFill >= RECT_FILL && p.floors <= HOTEL_ROOF_MAX_FLOORS && area < 6000) {
      p.roof = 'hipped';
      const [mat, idx] = pick([CLAY_TILE, CLAY_ROUND, CLAY], r('hotelRoof'));
      p.roofMat = mat;
      p.roofTint = shade(taggedRoof || ROOF_TINTS[mat][pick(idx, r('hotelRoofTint'))]);
    } else if (p.roof !== 'flat' && p.floors > HOTEL_ROOF_MAX_FLOORS) p.roof = 'flat';
  } else if (use === 'motel') {
    masonry('stucco', MOTEL_STUCCO);
    if (guessedHeight) { p.floors = Math.min(p.floors, 2); p.eaveH = p.floors * p.floorH; }
  } else if (use === 'pub' || use === 'bar') {
    masonry(warm && r('pubWall') < 0.4 ? 'stucco' : 'brick');
    if (p.wallFamily === 'brick' && r('pubDark') < 0.5) { p.wall = 'brickDark'; p.wallTint = shade(tagged || [1, 1, 1]); }
    p.shopFloor = true;
  } else if (use) {
    // restaurants, cafés and takeaways: a painted or brick front over the shop floor
    masonry(warm ? (r('foodWall') < 0.7 ? 'stucco' : 'brick') : (r('foodWall') < 0.5 ? 'brick' : 'stucco'), warm ? HOTEL_STUCCO : null);
    p.shopFloor = true;
  } else {
    masonry(warm ? 'stucco' : (r('histWall') < 0.5 ? 'brick' : 'stone'), warm ? HOTEL_STUCCO : null);
  }
  if (p.kind === 'block') p.chimneyShare = 0;
  return p;
}

// ── Mesh accumulation ────────────────────────────────────────────────────────

class MeshBuilder {
  constructor() {
    this.parts = new Map();   // material key -> { pos: [], uv: [], col: [] }
  }

  part(mat) {
    let p = this.parts.get(mat);
    if (!p) { p = { pos: [], uv: [], col: [], idx: [] }; this.parts.set(mat, p); }
    return p;
  }

  tri(mat, a, b, c, ua, ub, uc, col) {
    if (winterRoofs && isRoofMat(mat)) { mat = 'roofSnow'; col = SNOW_ROOF_TINT; }
    const p = this.part(mat);
    const base = p.pos.length / 3;
    p.pos.push(...a, ...b, ...c);
    p.uv.push(...ua, ...ub, ...uc);
    for (let i = 0; i < 3; i++) p.col.push(col[0], col[1], col[2]);
    p.idx.push(base, base + 1, base + 2);
  }

  /**
   * Quad a-b-c-d counter-clockwise seen from its front: four shared
   * vertices, not six (indexed: a third less vertex data in the DAE, which
   * ran to gigabytes for a city).
   */
  quad(mat, a, b, c, d, ua, ub, uc, ud, col) {
    if (winterRoofs && isRoofMat(mat)) { mat = 'roofSnow'; col = SNOW_ROOF_TINT; }
    const p = this.part(mat);
    const base = p.pos.length / 3;
    p.pos.push(...a, ...b, ...c, ...d);
    p.uv.push(...ua, ...ub, ...uc, ...ud);
    for (let i = 0; i < 4; i++) p.col.push(col[0], col[1], col[2]);
    p.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  toMesh(name) {
    // Copy into preallocated typed arrays: spreading a whole neighbourhood's
    // vertices into push() overflows the call stack.
    let total = 0;
    let totalIdx = 0;
    for (const p of this.parts.values()) { total += p.pos.length / 3; totalIdx += p.idx.length; }
    if (total === 0) return null;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(total * 3);
    const uv = new Float32Array(total * 2);
    const col = new Float32Array(total * 3);
    const index = new Uint32Array(totalIdx);
    const materials = [];
    let start = 0;
    let istart = 0;
    for (const [mat, p] of this.parts) {
      const count = p.pos.length / 3;
      if (count === 0) continue;
      pos.set(p.pos, start * 3);
      uv.set(p.uv, start * 2);
      col.set(p.col, start * 3);
      for (let k = 0; k < p.idx.length; k++) index[istart + k] = p.idx[k] + start;
      geo.addGroup(istart, p.idx.length, materials.length);
      materials.push(new THREE.MeshStandardMaterial({ name: isPackKey(mat) ? packMaterialName(packIdOf(mat)) : BUILDING_MATERIALS[mat], vertexColors: true }));
      start += count;
      istart += p.idx.length;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, materials);
    mesh.name = name;
    return mesh;
  }
}

// ── Walls ────────────────────────────────────────────────────────────────────

function wallStrip(m, mat, a, b, z0, z1, col, uvScale = wallUvM(mat)) {
  const L = fastHypot(b[0] - a[0], b[1] - a[1]);
  m.quad(mat, [a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1],
    [0, z0 / uvScale], [L / uvScale, z0 / uvScale], [L / uvScale, z1 / uvScale], [0, z1 / uvScale], col);
}

function bandFloor(m, mat, band, a, b, z0, z1, col, seed, edge, floor) {
  const L = fastHypot(b[0] - a[0], b[1] - a[1]);
  const [, perSheet, allowed] = band;
  const bay = TILE_PX_M / perSheet;
  const nb = Math.round(L / bay);
  const [v0, v1] = bandV(band);
  if (nb < 1) {
    // a short wall: the plain strip at the sheet's left edge
    m.quad(mat, [a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1],
      [0, v0], [0.012, v0], [0.012, v1], [0, v1], col);
    return;
  }
  if (!allowed) {
    const u1 = nb / perSheet;
    m.quad(mat, [a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1],
      [0, v0], [u1, v0], [u1, v1], [0, v1], col);
    return;
  }
  for (let k = 0; k < nb; k++) {
    const t0 = k / nb; const t1 = (k + 1) / nb;
    const p = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0];
    const q = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1];
    const bayIdx = pick(allowed, hash01(seed, edge, floor, k));
    const u0 = bayIdx / perSheet; const u1 = (bayIdx + 1) / perSheet;
    m.quad(mat, [p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1], [p[0], p[1], z1],
      [u0, v0], [u1, v0], [u1, v1], [u0, v1], col);
  }
}

// A church's windows along one wall (with the texture pack's window sheet): tall lancets in dressed stone, evenly
// spaced, their sills above head height, on walls long and high enough; a round window high on a short high wall (a
// gable end). Returns how many were set. Churches had bare walls (the user, 2026-12-01).
const CHURCH_BAY_M = 4.2; const CHURCH_LIT_SHARE = 0.3;
function churchWindows(m, a, b, base, eave, sheet) {
  const L = fastHypot(b[0] - a[0], b[1] - a[1]); const wallH = eave - base;
  if (L < 3.2 || wallH < 4.2) return 0;
  const dx = (b[0] - a[0]) / L; const dy = (b[1] - a[1]) / L; const ox = dy * WIN_OUT_M; const oy = -dx * WIN_OUT_M;
  const { cols, rows, styles } = sheet.cells;
  const cell = (name) => { const k = styles.indexOf(name); const c = k % cols; const r = Math.floor(k / cols) + (sheet.lit ? rows / 2 : 0); const e = 0.002; return [c / cols + e, (c + 1) / cols - e, 1 - (r + 1) / rows + e, 1 - r / rows - e]; };
  const quad = (t, z0, w, h, uv) => {
    const cx = a[0] + (b[0] - a[0]) * t + ox; const cy = a[1] + (b[1] - a[1]) * t + oy; const [u0, u1, v0, v1] = uv;
    const p = [cx - dx * w / 2, cy - dy * w / 2]; const q = [cx + dx * w / 2, cy + dy * w / 2];
    m.quad(sheet.mat, [p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z0 + h], [p[0], p[1], z0 + h], [u0, v0], [u1, v0], [u1, v1], [u0, v1], [1, 1, 1]);
  };
  const sill = Math.min(2.0, wallH * 0.3); const h = Math.min(4.2, wallH - sill - 0.9); if (h < 1.8) return 0;
  const w = Math.min(1.5, Math.max(1.0, h * 0.36));
  const n = Math.max(1, Math.floor(L / CHURCH_BAY_M));
  for (let k = 0; k < n; k++) quad((k + 0.5) / n, base + sill, w, h, cell('lancet'));
  return n;
}

// The texture pack's window sheet (services/buildingTexturePack.js; scripts/build-building-texture-pack.py gen_windows):
// a window's own size by style [width, height] where it differs from the house's, and how often a house takes a style.
const SHEET_STYLE_SIZES = { casement: [1.2, 1.3], cottage: [1.0, 1.2], transom: [1.15, 1.75], picture: [1.9, 1.4], apt3: [1.9, 1.5], apt2: [1.5, 1.5] };
const SHEET_STYLE_SHARES = [['sash1', 3], ['sash2', 2.5], ['sash6', 2.5], ['casement', 2], ['transom', 1], ['cottage', 1.5]];
const LIT_ROOMS_SHARE = 0.55;         // in a house with its lights on, the rooms that are lit (the rest dark)
const PICTURE_WINDOW_SHARE = 0.3;    // houses with one wide picture window on the ground floor of each long wall
const SMALL_UPPER_SHARE = 0.35;      // houses whose upper windows are lower than the ground floor's
const WINDOW_HEAD_M = WIN_SILL + WIN_H;   // window heads line up at this height above the floor, whatever the window's height

/**
 * A house's windows along one wall. `winUv`: the game sheet's cut-out (lit or dark). `sheet` (with the texture pack):
 * { mat, cells: { cols, rows, styles }, lit }: each window a cell of MapNG's window sheet in the house's style, a wide
 * picture window on the ground floor of some, lower windows upstairs on some, louvred shutters in the house's colour.
 */
function houseWindows(m, a, b, base, floors, floorH, zTop, winUv = WIN_UV, look = null, sheet = null) {
  const L = fastHypot(b[0] - a[0], b[1] - a[1]);
  const bay = look?.bay || HOUSE_BAY_M;
  const style = sheet ? (look?.winStyle || 'sash1') : null;
  const [sw, sh] = (style && SHEET_STYLE_SIZES[style]) || [];
  const W = sw || look?.winW || WIN_W; const H0 = sh || look?.winH || WIN_H;
  const nb = Math.floor(L / bay);
  if (nb < 1 || L < 2) return;
  const dx = (b[0] - a[0]) / L; const dy = (b[1] - a[1]) / L;
  const ox = dy * WIN_OUT_M; const oy = -dx * WIN_OUT_M;      // outward (ring is counter-clockwise)
  const white = [1, 1, 1];
  // one cell of the sheet: [u0, u1, v0 (foot), v1 (head)], a hair inside the cell (no bleed from its neighbour)
  const cell = (name, lit) => {
    const { cols, rows, styles } = sheet.cells; const k = Math.max(0, styles.indexOf(name));
    const c = k % cols; const r = Math.floor(k / cols) + (lit ? rows / 2 : 0); const e = 0.002;
    return [c / cols + e, (c + 1) / cols - e, 1 - (r + 1) / rows + e, 1 - r / rows - e];
  };
  // (two windows side by side where the bay has room for them; shutters only on single windows with room either side)
  const paired = !!look?.paired && L / nb >= 2 * W + 0.9;
  const shutterW = W * SHUTTER_W_SHARE;
  const shutters = look?.shutterTint && !paired && L / nb >= W + 2 * shutterW + 0.5 ? look.shutterTint : null;
  const pane = (cx, cy, zf, w, h, uv) => {
    const [u0, u1, v0, v1] = uv;
    const p = [cx - dx * w / 2, cy - dy * w / 2]; const q = [cx + dx * w / 2, cy + dy * w / 2];
    m.quad(sheet ? sheet.mat : 'facade', [p[0], p[1], zf], [q[0], q[1], zf], [q[0], q[1], zf + h], [p[0], p[1], zf + h], [u0, v0], [u1, v0], [u1, v1], [u0, v1], white);
  };
  // a shutter beside the window, its top and foot inside the window's frame: a louvred leaf of the sheet in the
  // house's shutter colour, or without the pack a painted board
  const board = (cx, cy, zf, h) => {
    const p = [cx - dx * shutterW / 2, cy - dy * shutterW / 2]; const q = [cx + dx * shutterW / 2, cy + dy * shutterW / 2];
    const z0 = zf + (sheet ? 0 : 0.1); const z1 = zf + h - (sheet ? 0 : 0.04);
    if (sheet) { const [u0, u1, v0, v1] = cell('louvre', false); m.quad(sheet.mat, [p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1], [p[0], p[1], z1], [u0, v0], [u1, v0], [u1, v1], [u0, v1], shutters); return; }
    m.quad('stucco', [p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1], [p[0], p[1], z1], [0, 0], [shutterW / SIDING_UV_M, 0], [shutterW / SIDING_UV_M, (z1 - z0) / SIDING_UV_M], [0, (z1 - z0) / SIDING_UV_M], shutters);
  };
  // (in a lit house some rooms are lit and some dark, window by window)
  const litHere = (f, k) => !!sheet.lit && (!sheet.litAt || sheet.litAt(f, k));
  const uvLit = sheet ? cell(style, true) : winUv; const uvDark = sheet ? cell(style, false) : winUv;
  // (the picture window: where the wall has two bays or more and the bay has the room)
  const pictureW = sheet && look?.picture && !paired && nb >= 2 ? Math.min(SHEET_STYLE_SIZES.picture[0], L / nb - 0.7) : 0;
  for (let f = 0; f < floors; f++) {
    const H = f > 0 && sheet && look?.smallUpper ? H0 * 0.84 : H0;
    // (heads line up: a lower window sits higher off the floor)
    const zf = base + f * floorH + (sheet ? Math.max(WIN_SILL, WINDOW_HEAD_M - H) : WIN_SILL);
    if (zf + H > zTop - 0.2) continue;
    for (let k = 0; k < nb; k++) {
      if (f === 0 && nb % 2 === 1 && k === (nb - 1) / 2) continue;   // where a front door would be
      const t = (k + 0.5) / nb;
      const cx = a[0] + (b[0] - a[0]) * t + ox; const cy = a[1] + (b[1] - a[1]) * t + oy;
      if (f === 0 && k === 0 && pictureW >= 1.4) {
        const ph = SHEET_STYLE_SIZES.picture[1];
        pane(cx, cy, base + WINDOW_HEAD_M - ph, pictureW, ph, cell('picture', litHere(f, k)));
      } else if (paired) {
        const off = (W + 0.12) / 2;
        const uv = sheet && litHere(f, k) ? uvLit : uvDark;
        pane(cx - dx * off, cy - dy * off, zf, W, H, uv); pane(cx + dx * off, cy + dy * off, zf, W, H, uv);
      } else {
        pane(cx, cy, zf, W, H, sheet && litHere(f, k) ? uvLit : uvDark);
        if (shutters) { const off = (W + shutterW) / 2 + 0.02; board(cx - dx * off, cy - dy * off, zf, H); board(cx + dx * off, cy + dy * off, zf, H); }
      }
    }
  }
}

// ── Roofs ────────────────────────────────────────────────────────────────────

function flatRoof(m, ring, holes, z, mat, col, { down = false } = {}) {
  const contour = ring.map(([x, y]) => new THREE.Vector2(x, y));
  const holeVecs = holes.map((h) => h.map(([x, y]) => new THREE.Vector2(x, y)));
  const tris = THREE.ShapeUtils.triangulateShape(contour, holeVecs);
  const all = [...ring, ...holes.flat()];
  const uvM = roofUvM(mat);
  for (const [i, j, k] of tris) {
    let a = all[i]; let b = all[j]; let c = all[k];
    if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0) [b, c] = [c, b];   // face up
    if (down) [b, c] = [c, b];   // (the underside of a part that starts above the ground: seen from below)
    m.tri(mat, [a[0], a[1], z], [b[0], b[1], z], [c[0], c[1], z],
      [a[0] / uvM, a[1] / uvM], [b[0] / uvM, b[1] / uvM], [c[0] / uvM, c[1] / uvM], col);
  }
}

const SKELETON_MAX_AREA_M2 = 1200;   // (a skeleton roof for houses and halls; a larger odd footprint stays flat)
const SKELETON_MAX_AREA_WORSHIP_M2 = 4000; const SKELETON_MAX_PITCH_DEG = 38;
/**
 * A hipped roof from a footprint's straight skeleton (services/roofSkeleton.js): each wall's face rises from the
 * eaves at the roof's angle. No overhang: the faces start on the walls.
 */
function skeletonRoofMesh(m, skel, z, pitchDeg, mat, col, wallMat = null, wallCol = null) {
  const t = Math.tan((pitchDeg * Math.PI) / 180); const along = 1 / Math.cos((pitchDeg * Math.PI) / 180);
  const uvM = roofUvM(mat);
  for (const face of skel.faces) {
    const [e0, e1] = face.edge; const len = fastHypot(e1[0] - e0[0], e1[1] - e0[1]) || 1;
    const ex = (e1[0] - e0[0]) / len; const ey = (e1[1] - e0[1]) / len;
    // (the texture's rows run along the wall, its courses up the slope)
    const uv = (p) => [((p[0] - e0[0]) * ex + (p[1] - e0[1]) * ey) / uvM, (p[2] * along) / uvM];
    if (face.gable) {
      // (a gabled end, roofSkeleton.js gableEnds: an upright triangle of wall over the end wall, facing out)
      const [a, b, c] = face.pts; const wm = wallMat || 'stucco'; const wu = wallUvM(wm); const h = c[2] * t;
      m.tri(wm, [a[0], a[1], z], [b[0], b[1], z], [c[0], c[1], z + h], [0, z / wu], [len / wu, z / wu], [len / 2 / wu, (z + h) / wu], wallCol || [1, 1, 1]);
      continue;
    }
    const tris = THREE.ShapeUtils.triangulateShape(face.pts.map((p) => new THREE.Vector2(p[0], p[1])), []);
    for (const [i, j, k] of tris) {
      let a = face.pts[i]; let b = face.pts[j]; let c = face.pts[k];
      if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0) [b, c] = [c, b];   // face up
      m.tri(mat, [a[0], a[1], z + a[2] * t], [b[0], b[1], z + b[2] * t], [c[0], c[1], z + c[2] * t], uv(a), uv(b), uv(c), col);
    }
  }
}

function pitchedRoof(m, box, z, plan, wallMat, wallUv, detail = m) {
  const { cx, cy, ux, uy } = box;
  const vx = -uy; const vy = ux;
  const hl = box.length / 2 + ROOF_OVERHANG_M;
  const hw = box.width / 2 + ROOF_OVERHANG_M;
  const rise = Math.tan((plan.pitch * Math.PI) / 180) * (box.width / 2);
  const P = (u, v, h) => [cx + ux * u + vx * v, cy + uy * u + vy * v, z + h];
  const mat = plan.roofMat;
  const col = plan.roofTint;
  const slope = fastHypot(hw, rise);
  const hip = plan.roof === 'hipped' ? Math.min(box.width / 2, hl * 0.95) : 0;
  const rl = hl - hip;                         // ridge half-length
  const eaveDrop = -ROOF_OVERHANG_M * Math.tan((plan.pitch * Math.PI) / 180);
  const uvM = roofUvM(mat);
  const uvR = (u, s) => [u / uvM, s / uvM];
  // two long slopes (trapezoids for hipped, rectangles for gabled)
  for (const side of [1, -1]) {
    const e0 = P(-hl, side * hw, eaveDrop); const e1 = P(hl, side * hw, eaveDrop);
    const r1 = P(rl, 0, rise); const r0 = P(-rl, 0, rise);
    const [a, b, c, d] = side > 0 ? [e1, e0, r0, r1] : [e0, e1, r1, r0];
    const [ua, ub, uc, ud] = side > 0
      ? [uvR(hl, 0), uvR(-hl, 0), uvR(-rl, slope), uvR(rl, slope)]
      : [uvR(-hl, 0), uvR(hl, 0), uvR(rl, slope), uvR(-rl, slope)];
    m.quad(mat, a, b, c, d, ua, ub, uc, ud, col);
  }
  if (plan.roof === 'hipped') {
    for (const end of [1, -1]) {
      const e0 = P(end * hl, -end * hw, eaveDrop); const e1 = P(end * hl, end * hw, eaveDrop); const r = P(end * rl, 0, rise);
      m.tri(mat, e0, e1, r, uvR(-hw, 0), uvR(hw, 0), uvR(0, slope), col);
    }
  }
  // (the painted underside: near detail only)
  roofUnderside(detail, P, { hl, hw, rl, rise, eaveDrop, hipped: plan.roof === 'hipped', tint: plan.look?.trimTint || SOFFIT_TINT });
  if (plan.roof !== 'hipped') {
    // gable ends in the wall material, flush with the walls' oriented box
    const gw = box.width / 2;
    for (const end of [1, -1]) {
      const l = box.length / 2;
      const a = P(end * l, -end * gw, 0); const b = P(end * l, end * gw, 0); const c = P(end * l, 0, rise);
      const L = box.width;
      m.tri(wallMat, a, b, c, [0, z / wallUv], [L / wallUv, z / wallUv], [L / 2 / wallUv, (z + rise) / wallUv], plan.wallTint);
    }
  }
}

// A quad in the soffit material, turned to face `want` (the slab's faces
// are built in whatever order, then turned outwards).
function facingQuad(m, a, b, c, d, want, uvs, tint = SOFFIT_TINT) {
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  const [ua, ub, uc, ud] = uvs;
  if (n[0] * want[0] + n[1] * want[1] + n[2] * want[2] >= 0) m.quad('stucco', a, b, c, d, ua, ub, uc, ud, tint);
  else m.quad('stucco', a, d, c, b, ua, ud, uc, ub, tint);
}

/**
 * The underside and edges of a pitched roof (P: roof frame to world; u along
 * the ridge, v across it): every slope again ROOF_THICK_M under the tiles,
 * facing down, and fascia boards along the eaves and up the gable edges.
 */
function roofUnderside(m, P, { hl, hw, rl, rise, eaveDrop, hipped, tint = SOFFIT_TINT }) {
  const t = -ROOF_THICK_M;
  const D = (u, v, h) => P(u, v, h + t);
  const uv = (a, b) => [[0, 0], [a / SIDING_UV_M, 0], [a / SIDING_UV_M, b / SIDING_UV_M], [0, b / SIDING_UV_M]];
  const down = [0, 0, -1];
  const centre = P(0, 0, 0);
  const out = (p) => [p[0] - centre[0], p[1] - centre[1], 0];
  const slope = fastHypot(hw, rise - eaveDrop);
  for (const side of [1, -1]) {
    // under the long slope
    facingQuad(m, D(-hl, side * hw, eaveDrop), D(hl, side * hw, eaveDrop), D(rl, 0, rise), D(-rl, 0, rise), down, uv(2 * hl, slope), tint);
    // the eave's fascia
    const a = P(-hl, side * hw, eaveDrop); const b = P(hl, side * hw, eaveDrop);
    facingQuad(m, a, b, D(hl, side * hw, eaveDrop), D(-hl, side * hw, eaveDrop), out(P(0, side * hw, 0)), uv(2 * hl, ROOF_THICK_M), tint);
  }
  for (const end of [1, -1]) {
    if (hipped) {
      // under the hip's end, its eave's fascia
      const e0 = D(end * hl, -end * hw, eaveDrop); const e1 = D(end * hl, end * hw, eaveDrop); const r = D(end * rl, 0, rise);
      const n = [e1[0] - e0[0], e1[1] - e0[1], e1[2] - e0[2]];
      const v = [r[0] - e0[0], r[1] - e0[1], r[2] - e0[2]];
      const nrm = [n[1] * v[2] - n[2] * v[1], n[2] * v[0] - n[0] * v[2], n[0] * v[1] - n[1] * v[0]];
      if (nrm[2] > 0) m.tri('stucco', e0, r, e1, [0, 0], [0.5, 1], [1, 0], tint);
      else m.tri('stucco', e0, e1, r, [0, 0], [1, 0], [0.5, 1], tint);
      const a = P(end * hl, -end * hw, eaveDrop); const b = P(end * hl, end * hw, eaveDrop);
      facingQuad(m, a, b, e1, e0, out(P(end * hl, 0, 0)), uv(2 * hw, ROOF_THICK_M), tint);
    } else {
      // the gable's two rake fascias, eave to ridge
      for (const side of [1, -1]) {
        const a = P(end * hl, side * hw, eaveDrop); const b = P(end * hl, 0, rise);
        facingQuad(m, a, b, D(end * hl, 0, rise), D(end * hl, side * hw, eaveDrop), out(P(end * hl, 0, 0)), uv(slope, ROOF_THICK_M), tint);
      }
    }
  }
}

// ── Public entry ─────────────────────────────────────────────────────────────

/**
 * Textured meshes for every OSM building feature.
 *
 * project(lat, lng) -> [x, y, groundZ] in BeamNG world metres (Z up).
 * Returns { meshes: THREE.Mesh[], count } — one mesh per ~MESH_BATCH
 * buildings so no single geometry grows unbounded.
 */
const MESH_BATCH = 400;
export const BUILDING_TILE_M = 256;
const PARAPET_H = PARAPET.h;  // (a nave's roof sits on the parapet's height)
const BRIDGE_PART_MAN_MADE = new Set(['pier', 'bridge']);
const BRIDGE_PART_BUILDINGS = new Set(['bridge', 'bridge_structure']);
const SKIRT_SLOPE_M = 1;       // ground falling more than this under a footprint: the walls carry on SKIRT_M under its lowest corner
const SKIRT_M = 3;
const SHOP_STREET_M = 20;      // a shop's wall this near a street gets its shopfronts
const ROOF_PLANT_M2 = 200;     // flat roofs this large carry plant
const FORT_POINT_DEG = 100;    // a fort's corners sharper than this inside: its bastions' points (sentry boxes; a bastion's shoulders run 105-110)
const CASTLE_CORNER_DEG = 135; // a castle's corners sharper than this: round towers
const FORT_CORNERS_MAX = 12;
const WORSHIP_CLASSES = new Set(['church', 'chapel', 'cathedral', 'mosque', 'temple', 'synagogue', 'shrine']);   // buildings' shapes: one per tile this size (the export may pick larger on big maps)

// BeamNG reads trailing digits of a Collada node name as its detail level
// (official shapes: *_a700, *_a160, Colmesh-1), so "buildings_1" + "buildings_2"
// made the whole shape "invalid detail levels" and nothing rendered. Batch
// names use letters: buildings_a, buildings_b, ... buildings_aa.
// Both detail levels at once: what a building is made of goes to its tile's
// full and lite meshes alike; laid-over windows, soffits and the like only to
// the full one (the lite mesh is what a tile shows from a few hundred metres).
class TeeBuilder {
  constructor(a, b) { this.a = a; this.b = b; }
  tri(...args) { this.a.tri(...args); this.b.tri(...args); }
  quad(...args) { this.a.quad(...args); this.b.quad(...args); }
}

export function letterName(index) {
  let n = index;
  let out = '';
  do {
    out = String.fromCharCode(97 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}
const MAX_AREA_M2 = 50000;

// ── Multi-storey car parks ───────────────────────────────────────────────────
// OSM building=parking, or a building with amenity=parking +
// parking=multi-storey: no reusable garage ships with BeamNG (its levels'
// garages are one-off site meshes), so one is built here: open concrete
// decks GARAGE_FLOOR_M apart on perimeter columns, parapets round the upper
// decks, and two ramp lanes along one long side climbing in turn, +u then
// -u, so each deck's ramp starts where the last one landed (a drivable
// helix). All of it is in the buildings' collision mesh.
const GARAGE_FLOOR_M = 3.0;
const GARAGE_SLAB_M = 0.3;
const GARAGE_PARAPET_M = 1.0;
const GARAGE_LANE_M = 3.6;
const GARAGE_INSET_M = 1.0;      // (clear of the perimeter columns)
const GARAGE_COLUMN_M = 0.5;
const GARAGE_COLUMN_STEP_M = 8;
const GARAGE_RAMP_WALL_M = 0.9;
const GARAGE_RAMP_EASE_M = 3;
const GARAGE_BAY_W = 2.5;
const GARAGE_BAY_L = 5.5;
const GARAGE_AISLE_M = 6.5;
const GARAGE_LINE_W = 0.12;
const GARAGE_LIGHT_STEP_M = 9;
const DECK_TINT = [0.58, 0.58, 0.57];
const DECK_TOP_MAT = 'roofFlat';
const DECK_TOP_TINT = [0.95, 0.92, 0.86];
const LINE_TINT = [1, 1, 1];

/** Whether an OSM feature is a multi-storey car park. */
export function isGarageFeature(feature) {
  const t = feature?.tags || {};
  if (!t.building) return false;
  if (t.building === 'parking') return true;
  return t.amenity === 'parking' && t.parking === 'multi-storey';
}

function garageLevels(tags) {
  const lv = Number.parseInt(tags['parking:levels'] ?? tags['building:levels'], 10);
  if (Number.isFinite(lv) && lv > 0) return Math.max(2, Math.min(12, lv));
  const h = parseMeters(tags.height);
  if (Number.isFinite(h)) return Math.max(2, Math.min(12, Math.round(h / GARAGE_FLOOR_M)));
  return 4;
}

/**
 * The garage's layout in its oriented box, or null when the footprint is too
 * small or too irregular to hold the ramps (it is built as a plain building).
 */
export function planGarage(ring, tags = {}) {
  const box = orientedBox(ring);
  if (!box) return null;
  const area = Math.abs(signedArea(ring));
  if (box.length < 30 || box.width < 14 || area / box.area < 0.8) return null;
  const rampLen = Math.max(16, Math.min(26, box.length - 14));
  const levels = garageLevels(tags);
  // the lanes run along the box's -v side, inset from its edge
  const v0 = -box.width / 2 + GARAGE_INSET_M;
  return { box, levels, rampLen, a: -rampLen / 2, b: rampLen / 2, laneV: [v0, v0 + GARAGE_LANE_M, v0 + 2 * GARAGE_LANE_M] };
}

/**
 * The bays of every deck: rows along the long side between the ramp lanes
 * and the far parapet (bays, aisle, bays back to back, ...), clear of the
 * cross-aisles at both ends. [{ u, v, du (+1: the car's nose toward +v),
 * row }] in the garage's box frame; the same on every deck.
 */
export function garageBays(g, ring) {
  const { box, laneV } = g;
  const vS = laneV[2]; const vE = box.width / 2 - 0.8;
  const uS = -box.length / 2 + 0.8 + GARAGE_AISLE_M; const uE = box.length / 2 - 0.8 - GARAGE_AISLE_M;
  const rows = [];
  let v = vE; let pending = 'row'; let id = 0;
  // from the far parapet in: a row against it, an aisle, two rows back to
  // back, an aisle, ... (a row's cars nose toward its back: the parapet or
  // the other row)
  while (v - vS >= GARAGE_BAY_L) {
    if (pending === 'aisle') {
      if (v - vS < GARAGE_AISLE_M + GARAGE_BAY_L) break;
      v -= GARAGE_AISLE_M; pending = 'row2'; continue;
    }
    // (against the parapet: nose to +v; after an aisle: nose away from it, to -v)
    rows.push({ v0: v - GARAGE_BAY_L, v1: v, nose: pending === 'row2' ? -1 : +1, id: id++ });
    v -= GARAGE_BAY_L;
    if (pending === 'row2' && v - vS >= GARAGE_BAY_L) { rows.push({ v0: v - GARAGE_BAY_L, v1: v, nose: +1, id: id++ }); v -= GARAGE_BAY_L; }
    pending = 'aisle';
  }
  const { cx, cy, ux, uy } = box;
  const vx = -uy; const vy = ux;
  const P = (u, w) => [cx + ux * u + vx * w, cy + uy * u + vy * w];
  const inside = (u, w) => inRingXY(...P(u, w), ring);
  const n = Math.floor((uE - uS) / GARAGE_BAY_W);
  const start = (uS + uE) / 2 - (n * GARAGE_BAY_W) / 2;
  const bays = [];
  for (const r of rows) {
    for (let k = 0; k < n; k++) {
      const u0 = start + k * GARAGE_BAY_W; const u1 = u0 + GARAGE_BAY_W;
      if (![[u0, r.v0], [u1, r.v0], [u1, r.v1], [u0, r.v1]].every(([a, b]) => inside(a, b))) continue;
      bays.push({ u: (u0 + u1) / 2, v: (r.v0 + r.v1) / 2, u0, u1, v0: r.v0, v1: r.v1, nose: r.nose, row: r.id, k });
    }
  }
  return { bays, rows, start, n };
}

function inRingXY(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]; const [xj, yj] = ring[j];
    if (((yi > y) !== (yj > y)) && x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-12) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Parking spots and ceiling lights of the multi-storey car parks, for the
 * level (city.sites.json, PointLights): { spots: [{ x, y, z, yaw }], lights:
 * [{ x, y, z }] }. project(lat, lng) -> [x, y, ground z].
 */
export function garageExtras(features, project) {
  const spots = []; const lights = [];
  for (const f of features || []) {
    if (f?.type !== 'building' || !isGarageFeature(f) || !(f.geometry?.length >= 3)) continue;
    const projected = f.geometry.map((p) => project(p.lat, p.lng));
    let ring = cleanRing(projected.map(([x, y]) => [x, y]));
    if (ring.length < 3) continue;
    if (signedArea(ring) < 0) ring = ring.reverse();
    const g = planGarage(ring, f.tags || {});
    if (!g) continue;
    const base = Math.max(...projected.map((p) => p[2]).filter(Number.isFinite));
    if (!Number.isFinite(base)) continue;
    const { cx, cy, ux, uy } = g.box;
    const vx = -uy; const vy = ux;
    const P = (u, w) => [cx + ux * u + vx * w, cy + uy * u + vy * w];
    const { bays } = garageBays(g, ring);
    for (let k = 0; k < g.levels; k++) {
      const z = base + k * GARAGE_FLOOR_M;
      for (const b of bays) {
        const [x, y] = P(b.u, b.v);
        // local Y (the car's length) along the bay's depth, nose toward its back
        const dx = vx * b.nose; const dy = vy * b.nose;
        spots.push({ x, y, z, yaw: Math.atan2(-dx, dy), w: GARAGE_BAY_W, l: GARAGE_BAY_L });
      }
    }
    // ceiling lights under every covered deck, on a grid clear of the ramp lanes
    const nu = Math.max(1, Math.floor(g.box.length / GARAGE_LIGHT_STEP_M));
    const nv = Math.max(1, Math.floor((g.box.width / 2 - g.laneV[2]) / GARAGE_LIGHT_STEP_M));
    for (let k = 0; k < g.levels - 1; k++) {
      const z = base + (k + 1) * GARAGE_FLOOR_M - GARAGE_SLAB_M - 0.15;
      for (let i = 0; i < nu; i++) {
        for (let j = 0; j < nv; j++) {
          const u = -g.box.length / 2 + (i + 0.5) * (g.box.length / nu);
          const w = g.laneV[2] + (j + 0.5) * ((g.box.width / 2 - g.laneV[2]) / nv);
          const [x, y] = P(u, w);
          if (inRingXY(x, y, ring)) lights.push({ x, y, z });
        }
      }
    }
  }
  return { spots, lights };
}

const downTri = (m, mat, a, b, c, col) => m.tri(mat, a, c, b, [a[0] / ROOF_UV_M, a[1] / ROOF_UV_M], [c[0] / ROOF_UV_M, c[1] / ROOF_UV_M], [b[0] / ROOF_UV_M, b[1] / ROOF_UV_M], col);

// (the driving surface matte: the concrete sheet mirrored the sky blue)
function slabFaces(m, ring, holes, z, mat, col) {
  flatRoof(m, ring, holes, z, DECK_TOP_MAT, DECK_TOP_TINT);
  // underside
  const contour = ring.map(([x, y]) => new THREE.Vector2(x, y));
  const holeVecs = holes.map((h) => h.map(([x, y]) => new THREE.Vector2(x, y)));
  const all = [...ring, ...holes.flat()];
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, holeVecs)) {
    let a = all[i]; let b = all[j]; let c = all[k];
    if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0) [b, c] = [c, b];
    downTri(m, mat, [a[0], a[1], z - GARAGE_SLAB_M], [b[0], b[1], z - GARAGE_SLAB_M], [c[0], c[1], z - GARAGE_SLAB_M], col);
  }
  // edges (ring counter-clockwise: outward faces; holes clockwise: into the hole)
  for (const r of [ring, ...holes]) {
    for (let i = 0; i < r.length; i++) wallStrip(m, mat, r[i], r[(i + 1) % r.length], z - GARAGE_SLAB_M, z, col);
  }
}

// a wall both faces (a parapet seen from the deck and from the street)
function wallBoth(m, mat, a, b, z0, z1, col) {
  wallStrip(m, mat, a, b, z0, z1, col);
  wallStrip(m, mat, b, a, z0, z1, col);
}

function columnBox(m, mat, x, y, ux, uy, z0, z1, col) {
  const h = GARAGE_COLUMN_M / 2;
  const vx = -uy; const vy = ux;
  const c = [[-h, -h], [h, -h], [h, h], [-h, h]].map(([p, q]) => [x + ux * p + vx * q, y + uy * p + vy * q]);
  for (let i = 0; i < 4; i++) wallStrip(m, mat, c[i], c[(i + 1) % 4], z0, z1, col);
}

/** Builds one garage into the mesh builder. Returns the deck count. */
// An open roof (building=roof, a carport the carport model did not take): its slab at its height on posts round the
// outline, open underneath; built as a shed with four walls to the ground it was a closed box (coverage level,
// 2026-11-24). Height: height= (to the roof's top), else OPEN_ROOF_H_M over the highest ground.
const OPEN_ROOF_H_M = 3; const OPEN_ROOF_SLAB_M = 0.22; const OPEN_ROOF_POST_M = 0.12; const OPEN_ROOF_POST_EVERY_M = 6;
export const OPEN_ROOF_CLASSES = new Set(['roof', 'carport']);
function buildOpenRoof(m, ring, holes, base, z0, tags = {}) {
  const tagged = parseMeters(tags.height);
  const top = base + (Number.isFinite(tagged) ? Math.max(2.2, tagged) : OPEN_ROOF_H_M);
  const under = top - OPEN_ROOF_SLAB_M;
  const roofCol = [0.62, 0.63, 0.65]; const postCol = [0.75, 0.76, 0.78];
  flatRoof(m, ring, holes, top, 'roofMetal', roofCol);
  // the underside, facing down
  const contour = ring.map(([x, y]) => new THREE.Vector2(x, y));
  const tris = THREE.ShapeUtils.triangulateShape(contour, holes.map((h) => h.map(([x, y]) => new THREE.Vector2(x, y))));
  const all = [...ring, ...holes.flat()];
  for (const [i, j, k] of tris) {
    let a = all[i]; let b = all[j]; let c = all[k];
    if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0) [b, c] = [c, b];
    m.tri('metalWhite', [a[0], a[1], under], [b[0], b[1], under], [c[0], c[1], under], [a[0] / 3, a[1] / 3], [b[0] / 3, b[1] / 3], [c[0] / 3, c[1] / 3], postCol);
  }
  // the slab's edge, and the posts: at each corner (set in) and along the edges
  const ccw = ring.reduce((acc, p, i) => { const q = ring[(i + 1) % ring.length]; return acc + p[0] * q[1] - q[0] * p[1]; }, 0) > 0;
  let posts = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]; const b = ring[(i + 1) % ring.length];
    const L = fastHypot(b[0] - a[0], b[1] - a[1]); if (L < 0.05) continue;
    const [p, q] = ccw ? [a, b] : [b, a];
    // (the edge and the posts in plain concrete: the corrugated sheet's 3 m tile over a 15 cm post showed as a wall
    // texture in stretched bands, Chicago 2026-12-11)
    m.quad('concrete', [p[0], p[1], under], [q[0], q[1], under], [q[0], q[1], top], [p[0], p[1], top], [0, 0], [L / 3, 0], [L / 3, OPEN_ROOF_SLAB_M / 3], [0, OPEN_ROOF_SLAB_M / 3], postCol);
    const ux = (b[0] - a[0]) / L; const uy = (b[1] - a[1]) / L;
    // (inward: the left of a counter-clockwise ring)
    const nx = (ccw ? -uy : uy) * 0.25; const ny = (ccw ? ux : -ux) * 0.25;
    const n = Math.max(1, Math.ceil(L / OPEN_ROOF_POST_EVERY_M));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const c = [a[0] + (b[0] - a[0]) * t + nx + ux * (k === 0 ? 0.25 : 0), a[1] + (b[1] - a[1]) * t + ny + uy * (k === 0 ? 0.25 : 0)];
      detailBox(m, 'concrete', c, [ux, uy], OPEN_ROOF_POST_M, OPEN_ROOF_POST_M, z0, under, postCol, { uvM: 3 });
      posts++;
    }
  }
  return posts;
}

// Ruins (building=ruins, ruins=yes, historic=ruins): roofless stone walls round the outline, broken to uneven heights
// stretch by stretch with a gap here and there; a whole roofed block stood there before (coverage level, 2026-11-24).
// Solid walls (each stretch a box), so they read from inside as from out.
const RUIN_WALL_T_M = 0.5; const RUIN_STRETCH_M = 1.5; const RUIN_GAP_SHARE = 0.12;
export const isRuin = (tags = {}) => String(tags.building || '').toLowerCase() === 'ruins' || String(tags.ruins || '').toLowerCase() === 'yes'
  || (String(tags.historic || '').toLowerCase() === 'ruins' && !!tags.building);
function buildRuin(m, ring, base, z0, wallH, tint, rnd) {
  const ccw = ring.reduce((acc, p, i) => { const q = ring[(i + 1) % ring.length]; return acc + p[0] * q[1] - q[0] * p[1]; }, 0) > 0;
  let pieces = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]; const b = ring[(i + 1) % ring.length];
    const L = fastHypot(b[0] - a[0], b[1] - a[1]); if (L < 0.3) continue;
    const ux = (b[0] - a[0]) / L; const uy = (b[1] - a[1]) / L;
    const nx = (ccw ? -uy : uy) * RUIN_WALL_T_M / 2; const ny = (ccw ? ux : -ux) * RUIN_WALL_T_M / 2;
    const n = Math.max(1, Math.round(L / RUIN_STRETCH_M));
    for (let k = 0; k < n; k++) {
      if (rnd('gap', i, k) < RUIN_GAP_SHARE && k > 0 && k < n - 1) continue;
      const t = (k + 0.5) / n;
      const c = [a[0] + (b[0] - a[0]) * t + nx, a[1] + (b[1] - a[1]) * t + ny];
      // (the corners stand tallest, as they do)
      const corner = k === 0 || k === n - 1;
      const h = wallH * (corner ? 0.8 + 0.2 * rnd('h', i, k) : 0.35 + 0.65 * rnd('h', i, k));
      // (a hair longer than the stretch: no slit between them; the end ones run to the corner)
      detailBox(m, 'stoneMixed', c, [ux, uy], L / n / 2 + (corner ? RUIN_WALL_T_M / 2 : 0.01), RUIN_WALL_T_M / 2, z0, base + h, tint, { uvM: 3 });
      pieces++;
    }
  }
  return pieces;
}

function buildGarage(m, ring, holes, base, z0, g) {
  const { box, levels, a, b, laneV } = g;
  const { cx, cy, ux, uy } = box;
  const vx = -uy; const vy = ux;
  const P = (u, v) => [cx + ux * u + vx * v, cy + uy * u + vy * v];
  const grey = [0.82, 0.82, 0.8];
  const deckTint = DECK_TINT;
  const { bays, rows } = garageBays(g, ring);
  const zOf = (k) => base + k * GARAGE_FLOOR_M;
  // lane j (ramp from deck j to j + 1): A (laneV 0-1) going +u when j is even,
  // B (laneV 1-2) going -u when odd
  const lane = (j) => (j % 2 === 0 ? [laneV[0], laneV[1]] : [laneV[1], laneV[2]]);
  const rectHole = (v1, v2) => {
    const r = [P(a, v1), P(b, v1), P(b, v2), P(a, v2)];
    return signedArea(r) > 0 ? r.slice().reverse() : r;
  };

  // ground deck: the footprint at the highest ground, its sides down past the lowest
  slabFaces(m, ring, holes, base, 'concrete', deckTint);
  for (let i = 0; i < ring.length; i++) wallStrip(m, 'concrete', ring[i], ring[(i + 1) % ring.length], z0, base - GARAGE_SLAB_M, grey);

  for (let k = 1; k < levels; k++) {
    const z = zOf(k);
    // the deck, open over the ramp lanes arriving (k - 1) and leaving (k)
    const lanes = [lane(k - 1), ...(k < levels - 1 ? [lane(k)] : [])];
    const v1 = Math.min(...lanes.map((l) => l[0])); const v2 = Math.max(...lanes.map((l) => l[1]));
    slabFaces(m, ring, [...holes, rectHole(v1, v2)], z, 'concrete', deckTint);
    // parapet round the deck
    for (let i = 0; i < ring.length; i++) wallBoth(m, 'concrete', ring[i], ring[(i + 1) % ring.length], z, z + GARAGE_PARAPET_M, grey);
  }

  // perimeter columns between the decks, just inside the outline
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]; const q = ring[(i + 1) % ring.length];
    const L = fastHypot(q[0] - p[0], q[1] - p[1]);
    if (L < 1) continue;
    const ex = (q[0] - p[0]) / L; const ey = (q[1] - p[1]) / L;
    const nx = -ey; const ny = ex;       // inward (counter-clockwise ring)
    const n = Math.max(1, Math.round(L / GARAGE_COLUMN_STEP_M));
    for (let s = 0; s < n; s++) {
      const t = (s + 0.5) / n * L;
      const x = p[0] + ex * t + nx * (GARAGE_COLUMN_M / 2 + 0.1); const y = p[1] + ey * t + ny * (GARAGE_COLUMN_M / 2 + 0.1);
      for (let k = 0; k < levels - 1; k++) columnBox(m, 'concrete', x, y, ex, ey, zOf(k), zOf(k + 1) - GARAGE_SLAB_M, grey);
    }
  }

  // stall lines on every deck (paint as thin quads just over the slab: one
  // decal would project onto every deck under it) and a column line where
  // two rows meet back to back, every third bay
  const lineQuad = (u, w0, w1, z) => {
    const h = GARAGE_LINE_W / 2;
    const q = [P(u - h, w0), P(u + h, w0), P(u + h, w1), P(u - h, w1)];
    const pts = q.map(([x, y]) => [x, y, z]);
    const nz = (pts[1][0] - pts[0][0]) * (pts[3][1] - pts[0][1]) - (pts[1][1] - pts[0][1]) * (pts[3][0] - pts[0][0]);
    if (nz > 0) m.quad('stucco', pts[0], pts[1], pts[2], pts[3], [0, 0], [0.05, 0], [0.05, 1], [0, 1], LINE_TINT);
    else m.quad('stucco', pts[0], pts[3], pts[2], pts[1], [0, 0], [0, 1], [0.05, 1], [0.05, 0], LINE_TINT);
  };
  const seenLine = new Set();
  for (const bay of bays) {
    for (const u of [bay.u0, bay.u1]) {
      const key = `${bay.row}:${u.toFixed(2)}`;
      if (seenLine.has(key)) continue;
      seenLine.add(key);
      for (let k = 0; k < levels; k++) lineQuad(u, bay.v0, bay.v1, zOf(k) + 0.012);
    }
  }
  for (let r = 0; r + 1 < rows.length; r++) {
    if (Math.abs(rows[r].v0 - rows[r + 1].v1) > 0.01) continue;   // back to back
    const w = rows[r].v0;
    const us = [...new Set(bays.filter((b) => b.row === rows[r].id && b.k % 3 === 0).map((b) => b.u0))];
    for (const u of us) {
      const [x, y] = P(u, w);
      for (let k = 0; k < levels - 1; k++) columnBox(m, 'concrete', x, y, ux, uy, zOf(k), zOf(k + 1) - GARAGE_SLAB_M, grey);
    }
  }

  // the ramps: a sloped slab per lane with a low wall each side, easing in
  // and out (the slope rises from 0 over GARAGE_RAMP_EASE_M at each end, so
  // a car meets both decks flat instead of a kink)
  const len = Math.abs(b - a);
  const e = Math.min(0.3, GARAGE_RAMP_EASE_M / len);
  const sMax = 1 / (1 - e);
  const rise = (t) => (t < e ? sMax * t * t / (2 * e)
    : t > 1 - e ? 1 - sMax * (1 - t) * (1 - t) / (2 * e)
      : sMax * e / 2 + sMax * (t - e));
  const ts = [0, e / 3, (2 * e) / 3, e, 1 - e, 1 - (2 * e) / 3, 1 - e / 3, 1];
  const d = GARAGE_SLAB_M;
  for (let j = 0; j < levels - 1; j++) {
    const [w1, w2] = lane(j);
    const up = j % 2 === 0;
    const uLo = up ? a : b; const uHi = up ? b : a;
    const zLo = zOf(j); const zHi = zOf(j + 1);
    for (let i = 0; i + 1 < ts.length; i++) {
      const tA = ts[i]; const tB = ts[i + 1];
      const uA = uLo + (uHi - uLo) * tA; const uB = uLo + (uHi - uLo) * tB;
      const zA = zLo + (zHi - zLo) * rise(tA); const zB = zLo + (zHi - zLo) * rise(tB);
      const p1 = P(uA, w1); const p2 = P(uA, w2); const p3 = P(uB, w2); const p4 = P(uB, w1);
      const t1 = [p1[0], p1[1], zA]; const t2 = [p2[0], p2[1], zA]; const t3 = [p3[0], p3[1], zB]; const t4 = [p4[0], p4[1], zB];
      const L = Math.abs(uB - uA) / ROOF_UV_M; const L0 = Math.abs(uA - uLo) / ROOF_UV_M;
      const uv = [[L0, w1 / ROOF_UV_M], [L0, w2 / ROOF_UV_M], [L0 + L, w2 / ROOF_UV_M], [L0 + L, w1 / ROOF_UV_M]];
      // top face up, whichever way the lane runs
      const nz = (t2[0] - t1[0]) * (t4[1] - t1[1]) - (t2[1] - t1[1]) * (t4[0] - t1[0]);
      if (nz > 0) m.quad(DECK_TOP_MAT, t1, t2, t3, t4, uv[0], uv[1], uv[2], uv[3], DECK_TOP_TINT);
      else m.quad(DECK_TOP_MAT, t1, t4, t3, t2, uv[0], uv[3], uv[2], uv[1], DECK_TOP_TINT);
      const b1 = [t1[0], t1[1], zA - d]; const b2 = [t2[0], t2[1], zA - d]; const b3 = [t3[0], t3[1], zB - d]; const b4 = [t4[0], t4[1], zB - d];
      if (nz > 0) m.quad('concrete', b1, b4, b3, b2, uv[0], uv[3], uv[2], uv[1], deckTint);
      else m.quad('concrete', b1, b2, b3, b4, uv[0], uv[1], uv[2], uv[3], deckTint);
      // side walls (both faces), following the ramp
      for (const [s0, s1] of [[t1, t4], [t2, t3]]) {
        const w = GARAGE_RAMP_WALL_M;
        const q0 = [s0[0], s0[1], s0[2] - d]; const q1 = [s1[0], s1[1], s1[2] - d];
        const r0 = [s0[0], s0[1], s0[2] + w]; const r1 = [s1[0], s1[1], s1[2] + w];
        const L2 = fastHypot(s1[0] - s0[0], s1[1] - s0[1]) / SIDING_UV_M;
        m.quad('concrete', q0, q1, r1, r0, [0, 0], [L2, 0], [L2, 0.4], [0, 0.4], grey);
        m.quad('concrete', q1, q0, r0, r1, [0, 0], [L2, 0], [L2, 0.4], [0, 0.4], grey);
      }
    }
  }
  return levels;
}

// The kind of street a building's height is compared within: houses with
// houses, blocks (flats, shops, offices) with blocks; sheds and halls not at all.
const heightGroup = (tags = {}, area) => {
  const cls = tags.building || 'yes';
  if (SHED_CLASSES.has(cls) || INDUSTRIAL_CLASSES.has(cls) || (cls === 'yes' && area < 40)) return null;
  if (HOUSE_CLASSES.has(cls) || (cls === 'yes' && area < 220)) return 'house';
  return 'block';
};
const NEIGHBOUR_LEVELS_M = 120;   // tagged buildings this close count
const NEIGHBOUR_LEVELS_MIN = 4;   // ... at least this many of them
const LEVEL_GUESS_M = 3;          // (a tagged height as floors, for the median)

/**
 * For each building with no height or levels: the median floors of the
 * tagged buildings of its group within NEIGHBOUR_LEVELS_M (at least
 * NEIGHBOUR_LEVELS_MIN of them). Map feature -> floors.
 */
export function neighbourLevels(features, project) {
  const known = []; const unknown = [];
  const CELL = NEIGHBOUR_LEVELS_M;
  const grid = new Map();
  for (const f of features || []) {
    if (f?.type !== 'building' || !Array.isArray(f.geometry) || f.geometry.length < 3) continue;
    const tags = f.tags || {};
    let cx = 0; let cy = 0; let a = 0;
    const pts = f.geometry.map((p) => project(p.lat, p.lng));
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
    for (const p of pts) { cx += p[0]; cy += p[1]; }
    cx /= pts.length; cy /= pts.length;
    const group = heightGroup(tags, Math.abs(a) / 2);
    if (!group) continue;
    const lv = Number.parseFloat(tags['building:levels'] ?? tags.levels);
    const h = parseMeters(tags.height);
    const floors = Number.isFinite(lv) && lv > 0 ? Math.round(lv) : Number.isFinite(h) && h > 0 ? Math.max(1, Math.round(h / LEVEL_GUESS_M)) : null;
    if (floors !== null) {
      const k = `${Math.floor(cx / CELL)},${Math.floor(cy / CELL)}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push({ x: cx, y: cy, group, floors });
      known.push(1);
    } else unknown.push({ f, x: cx, y: cy, group });
  }
  const out = new Map();
  if (!known.length) return out;
  for (const u of unknown) {
    const near = [];
    const gx = Math.floor(u.x / CELL); const gy = Math.floor(u.y / CELL);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const k of grid.get(`${gx + dx},${gy + dy}`) || []) {
        if (k.group === u.group && fastHypot(k.x - u.x, k.y - u.y) <= NEIGHBOUR_LEVELS_M) near.push(k.floors);
      }
    }
    if (near.length < NEIGHBOUR_LEVELS_MIN) continue;
    near.sort((a, b) => a - b);
    out.set(u.f, near[Math.floor(near.length / 2)]);
  }
  return out;
}

/**
 * A building footprint's first checks, shared by the builder and by the
 * exporter choosing which buildings fit under the cap (every footprint that
 * passes is built): { skip: reason } or its projected outline, ring (counter-
 * clockwise), area, tags, holes and ground heights.
 */
export function screenBuilding(f, project, businessTags = null) {
  if (!Array.isArray(f.geometry) || f.geometry.length < 3) return { skip: 'badGeometry' };
  // (a bridge's tower house: on its pier at the deck's height, mapng:base_z, not on the river bed)
  const baseZ = Number(f.tags?.['mapng:base_z']);
  const projected = f.geometry.map((p) => { const q = project(p.lat, p.lng); return Number.isFinite(baseZ) ? [q[0], q[1], baseZ] : q; });
  let ring = cleanRing(projected.map(([x, y]) => [x, y]));
  if (ring.length < 3) return { skip: 'badGeometry' };
  let area = signedArea(ring);
  if (area < 0) { ring = ring.reverse(); area = -area; }
  if (area < 4) return { skip: 'tiny' };
  const tags = businessTags?.get(f) || f.tags || {};
  if (area > MAX_AREA_M2 && !INDUSTRIAL_CLASSES.has(tags.building) && !BIG_BOX_CLASSES.has(tags.building)) return { skip: 'oversize' };
  // a bridge's pier or tower mapped as a building (the Zakim's 98 m pylon:
  // building=tower + man_made=pier stood as an office tower in the roadway):
  // the bridge builder draws its piers and the bridge styles its towers
  if (BRIDGE_PART_MAN_MADE.has(tags.man_made) || BRIDGE_PART_BUILDINGS.has(tags.building)) return { skip: 'bridgeParts' };
  // stands beside a field: tiered seating (sportsFields.js buildSeating), not a block
  if (tags.building === 'grandstand' || tags.building === 'bleachers' || tags.leisure === 'bleachers') return { skip: 'seating' };
  const holes = (f.holes || []).map((h) => {
    let hr = cleanRing(h.map((p) => project(p.lat, p.lng)).map(([x, y]) => [x, y]));
    if (hr.length >= 3 && signedArea(hr) > 0) hr = hr.reverse();
    return hr;
  }).filter((h) => h.length >= 3);
  const grounds = projected.map((p) => p[2]).filter(Number.isFinite);
  if (grounds.length === 0) return { skip: 'noGround' };
  return { projected, ring, area, tags, holes, grounds };
}

/**
 * What buildTexturedBuildings reads beyond each building, made once for all
 * of them (a worker thread builds a share of the buildings with it): the
 * features with a racetrack's stands tagged as such, the streets, the
 * neighbours' storeys, the businesses inside, each hotel's main building.
 */
export function buildingContext(features, project, raceways = []) {
  // a racetrack's untagged stands (long, narrow, along the raceway) built as grandstands
  const stands = tracksideStands(features, project, raceways);
  if (stands.size) features = features.map((f) => (stands.has(f) ? { ...f, tags: { ...f.tags, building: 'grandstand' } } : f));
  const streets = streetIndex(features, project);
  const levelsHints = neighbourLevels(features, project);
  // restaurants, pubs and hotels mapped as points inside a building: its use
  const businessTags = businessTagsByBuilding(features, project);
  // a hotel of several buildings has one entrance: its biggest, per name
  const hotelMain = new Map();
  for (const f of features) {
    if (f?.type !== 'building' || !(f.geometry?.length >= 3)) continue;
    const t = businessTags.get(f) || f.tags || {};
    if (!['hotel', 'motel'].includes(buildingUse(t)) || !t.name) continue;
    const r = f.geometry.map((q) => project(q.lat, q.lng));
    const a = Math.abs(signedArea(r));
    if (!hotelMain.has(t.name) || a > hotelMain.get(t.name).a) hotelMain.set(t.name, { f, a });
  }
  return { features, streets, levelsHints, businessTags, hotelMain };
}

/**
 * part: 'all'; 'buildings' (only the buildings: a worker's share, with the
 * context made for all of them); 'extras' (all but the buildings:
 * fountains, pools, fields, stands, racetracks), or half of them, 'water'
 * (fountains, pools) or 'fields' (the rest). tileKeyPrefix keeps two parts'
 * tiles apart.
 */
/**
 * A chunk's test for a ring in its own world metres (services/beamngStageSetup.js chunkOwns, as numbers for the
 * worker threads): true when the ring's mean point is in the chunk's core. Every chunk sees the same ring, so one
 * chunk and only one builds its mesh. No spec (a map in one piece): always true.
 */
export function ringOwned(spec, ring) {
  if (!spec) return true;
  let cx = 0; let cy = 0;
  for (const q of ring) { cx += q[0]; cy += q[1]; }
  const px = cx / ring.length / spec.sq + spec.N / 2; const py = spec.N / 2 - cy / ring.length / spec.sq;
  return px >= spec.core[0] && px < spec.core[2] && py >= spec.core[1] && py < spec.core[3];
}
const DWELLING_CLASSES = new Set(['house', 'residential', 'apartments', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'cabin', 'hotel', 'dormitory', 'farm', 'hut', 'static_caravan']);
export function buildTexturedBuildings(features, project, { maxBuildings = 20000, tileM = BUILDING_TILE_M, squareSize = 1, groundAt = null, drape = null, raceways = [], gateRoads = [], dams: damPlan = null, part = 'all', context = null, tileKeyPrefix = '', texturePack = null, ownsSpec = null, tubes = null, winterLights = false } = {}) {
  packSets = texturePack?.sets || null;
  winterRoofs = winterLights === true;
  // (a chunk: a mesh is built by the chunk whose core holds its ring's middle; the others count it and leave it)
  const mine = (ring) => { if (ringOwned(ownsSpec, ring)) return true; stats.otherChunk = (stats.otherChunk || 0) + 1; return false; };
  const ctx = context || buildingContext(features, project, raceways);
  features = ctx.features;
  const meshes = [];
  let count = 0;
  // buildings grouped by tile (their footprint's centre): one shape per tile
  // with a full and a lite detail level, so far tiles draw less and the
  // engine culls what is out of view (one shape for a whole city did neither)
  const tiles = new Map();
  const tileFor = (ring) => {
    let cx = 0; let cy = 0;
    for (const [x, y] of ring) { cx += x; cy += y; }
    const tx = Math.floor(cx / ring.length / tileM); const ty = Math.floor(cy / ring.length / tileM);
    const key = `${tileKeyPrefix}${tx}_${ty}`;
    let t = tiles.get(key);
    if (!t) {
      t = { key, origin: [(tx + 0.5) * tileM, (ty + 0.5) * tileM], full: [], lite: [], fullB: new MeshBuilder(), liteB: new MeshBuilder(), inBatch: 0 };
      tiles.set(key, t);
    }
    return t;
  };
  let builder = null;
  let detailB = null;
  // For the export report: why footprints were left out, and what was built.
  // (the dams, for the buildings that stand on one and for their own walls further down)
  const damsPlanned = groundAt ? (damPlan || planDams(features, project, { groundAt })) : [];
  const stats = {
    footprints: 0,
    skipped: { badGeometry: 0, tiny: 0, oversize: 0, noGround: 0, overCap: 0 },
    kinds: {}, classes: {}, roofs: {}, walls: {},
    floors: { min: Infinity, max: 0, sum: 0 }, height: { min: Infinity, max: 0, sum: 0 },
    groundSpread: { max: 0, over3m: 0 },
    shopFronts: 0, offices: 0, withHoles: 0,
    heightSource: {},
    details: {},
  };
  const { streets, levelsHints, businessTags, hotelMain } = ctx;
  const props = [];
  stats.props = props;
  const bump = (map, key) => { map[key] = (map[key] || 0) + 1; };

  const flushTile = (t) => {
    const full = t.fullB.toMesh(`buildings_${letterName(meshes.length)}`);
    if (full) { meshes.push(full); t.full.push(full); }
    const lite = t.liteB.toMesh(`lite_${letterName(t.lite.length)}`);
    if (lite) t.lite.push(lite);
    t.fullB = new MeshBuilder(); t.liteB = new MeshBuilder(); t.inBatch = 0;
  };
  const finish = () => {
    for (const t of tiles.values()) if (t.inBatch) flushTile(t);
    const tileList = [...tiles.values()].filter((t) => t.full.length).map(({ key, origin, full, lite }) => ({ key, origin, full, lite }));
    stats.tiles = tileList.length;
    return { meshes, count, stats, tiles: tileList };
  };

  for (const f of part === 'all' || part === 'buildings' ? features : []) {
    if (f?.type !== 'building') continue;
    stats.footprints++;
    if (count >= maxBuildings) { stats.skipped.overCap++; continue; }
    const sc = screenBuilding(f, project, businessTags);
    if (sc.skip) { stats.skipped[sc.skip] = (stats.skipped[sc.skip] || 0) + 1; continue; }
    const { projected, ring, area, tags, holes, grounds } = sc;
    if (!mine(ring)) continue;
    const zMin = Math.min(...grounds);
    const zMax = Math.max(...grounds);
    const c = f.geometry[0];
    // (one look for a set built as one: a bridge's tower houses, mapng:look_seed)
    const seed = f.tags?.['mapng:look_seed'] || `${f.id}:${c.lat.toFixed(6)}:${c.lng.toFixed(6)}`;
    // a multi-storey car park: decks and ramps (else, too small or odd for
    // ramps, a plain building)
    const tile = tileFor(ring);
    builder = new TeeBuilder(tile.fullB, tile.liteB);
    detailB = tile.fullB;
    // silos and tanks: cylinders on their footprint's circle
    const siloKind = tags.man_made === 'silo' || ['silo', 'grain_silo'].includes(tags.building) ? 'silo'
      : (tags.man_made === 'storage_tank' || ['storage_tank', 'tank'].includes(tags.building) ? 'tank' : null);
    if (siloKind && area < 2500) {
      const tagH = parseMeters(tags.height);
      const h = Number.isFinite(tagH) ? tagH : (siloKind === 'silo' ? 14 + 12 * hash01(seed, 'siloH') : 7 + 6 * hash01(seed, 'tankH'));
      silo(builder, ring, zMin - FOUNDATION_M, zMax - (zMin - FOUNDATION_M) + h, siloKind, siloKind === 'tank' ? [0.9, 0.9, 0.88] : [0.78, 0.77, 0.73]);
      stats.details.silos = (stats.details.silos || 0) + 1;
      bump(stats.kinds, siloKind);
      count++;
      if (++tile.inBatch >= MESH_BATCH) flushTile(tile);
      continue;
    }
    if (isRuin(tags) && !fortKind(tags)) {
      const ruinH = Number.isFinite(parseMeters(tags.height)) ? Math.min(parseMeters(tags.height), 8) : 2.5 + 2 * hash01(seed, 'ruinH');
      const pieces = buildRuin(builder, ring, zMax, zMin - FOUNDATION_M, ruinH, [0.86, 0.84, 0.8], (...k) => hash01(seed, 'ruin', ...k));
      stats.details.ruins = (stats.details.ruins || 0) + 1;
      bump(stats.kinds, 'ruin');
      if (globalThis.__MAPNG_BLD_DEBUG) globalThis.__MAPNG_BLD_DEBUG({ kind: 'ruin', id: f.id, pieces });
      count++;
      if (++tile.inBatch >= MESH_BATCH) flushTile(tile);
      continue;
    }
    if (OPEN_ROOF_CLASSES.has(String(tags.building || '').toLowerCase())) {
      const posts = buildOpenRoof(builder, ring, holes, zMax, zMin - FOUNDATION_M, tags);
      stats.details.openRoofs = (stats.details.openRoofs || 0) + 1;
      bump(stats.kinds, 'open roof');
      if (globalThis.__MAPNG_BLD_DEBUG) globalThis.__MAPNG_BLD_DEBUG({ kind: 'openRoof', id: f.id, posts });
      count++;
      if (++tile.inBatch >= MESH_BATCH) flushTile(tile);
      continue;
    }
    const garage = isGarageFeature(f) ? planGarage(ring, tags) : null;
    if (garage) {
      buildGarage(builder, ring, holes, zMax, zMin - FOUNDATION_M, garage);
      stats.garages = (stats.garages || 0) + 1;
      bump(stats.kinds, 'garage');
      count++;
      if (++tile.inBatch >= MESH_BATCH) flushTile(tile);
      continue;
    }
    const box = orientedBox(ring);
    const rectFill = box && box.area > 0 ? area / box.area : 0;
    // (on or against a dam; never a home or a hotel that happens to stand beside one)
    const onDam = damsPlanned.length && !DWELLING_CLASSES.has(String(tags.building || '').toLowerCase()) ? damBeside(damsPlanned, ring) : null;
    const aspect = box && box.length > 0 && box.width > 0 ? Math.max(box.length, box.width) / Math.min(box.length, box.width) : 2;
    // A footprint that is not one rectangle. As a few rectangles along its own walls (an L, a T, a U): a main roof
    // and a cross gable over each wing (services/roofParts.js). Any other shape, courtyards too: a hipped roof from
    // its straight skeleton (services/roofSkeleton.js). What had a pitched roof before keeps it exactly: the plan is
    // first made as it always was, and only a roof that would be flat is planned again with these.
    const planArgs = { area, seed, lat: c.lat, lon: c.lng, rectFill, levelsHint: levelsHints.get(f) ?? null, partOfDam: onDam ? damKind(onDam) : null, aspect };
    let plan = planBuilding(tags, planArgs);
    let parts = null; let skel = null;
    if (plan.roof === 'flat' && box && rectFill < RECT_FILL) {
      const probe = !holes.length ? roofParts(ring, box, 30) : null;
      // (a church is larger than a house and worth its roof: a cross of nave and transepts, an apse)
      const isWorship = tags.amenity === 'place_of_worship' || WORSHIP_CLASSES.has(plan.cls);
      const skelMax = isWorship ? SKELETON_MAX_AREA_WORSHIP_M2 : SKELETON_MAX_AREA_M2;
      const sk = !probe && area <= skelMax ? skeletonRoof(ring, holes) : null;
      if (probe || sk) {
        const again = planBuilding(tags, { ...planArgs, multiRoof: true });
        if (again.roof !== 'flat') {
          parts = probe && (again.kind !== 'block' || isWorship) ? roofParts(ring, box, again.pitch) : null;
          skel = parts ? null : (sk || (area <= skelMax ? skeletonRoof(ring, holes) : null));
          // (a church's nave and transepts end in gables, its apse keeps its facets)
          if (skel && isWorship) skel = gableEnds(skel);
          if (parts || skel) plan = again;
        }
      }
    }
    // (the optional texture pack: its sets on the walls and roof, where the building's kind has some; a building on
    // a dam keeps the dam's own stone)
    if (packSets && !onDam) {
      const jit = 1 + JITTER * (2 * hash01(seed, 'jit') - 1);
      plan = applyTexturePack(plan, tags, {
        pack: texturePack, r: (k) => hash01(seed, k), region: REGION_NAMES.get(regionStyle(c.lat, c.lng)),
        shade: (col) => col.map((v) => Math.max(0, Math.min(1, v * jit))),
        taggedWall: parseColour(tags['building:colour'] || tags['building:color'] || tags.colour), taggedRoof: parseColour(tags['roof:colour'] || tags['roof:color']),
        brickBand: plan.band === BAND_BRICK, hasWindowSheet: !!packSets[WINDOW_SHEET_ID]?.cells, trimColours: TRIM_COLOURS,
      });
      if (plan.masonryBlock) stats.details.masonryBlocks = (stats.details.masonryBlocks || 0) + 1;
      if (plan.packSets) { stats.packSets = stats.packSets || {}; for (const id of plan.packSets) stats.packSets[id] = (stats.packSets[id] || 0) + 1; }
    }
    if (onDam) stats.onDams = (stats.onDams || 0) + 1;
    bump(stats.heightSource, plan.heightSource);

    // (the pack's window sheet, counted among the sets this level uses once a house has windows)
    const isChurch = (tags.amenity === 'place_of_worship' || WORSHIP_CLASSES.has(plan.cls)) && plan.cls !== 'mosque' && String(tags.religion || 'christian').toLowerCase() === 'christian' && !plan.fort;
    const churchGlass = isChurch && !plan.band && !plan.office && !plan.windowless && !!packSets?.[WINDOW_SHEET_ID]?.cells?.styles?.includes('lancet');
    const windowSheet = packSets?.[WINDOW_SHEET_ID]?.cells && (plan.windows || churchGlass) ? { mat: packKey(WINDOW_SHEET_ID), cells: packSets[WINDOW_SHEET_ID].cells } : null;
    if (windowSheet) { stats.packSets = stats.packSets || {}; stats.packSets[WINDOW_SHEET_ID] = (stats.packSets[WINDOW_SHEET_ID] || 0) + 1; }
    // A part of a building mapped in parts (services/buildingParts.js) may start above the ground: its walls begin
    // there, with a soffit under it, and it gets none of a whole building's details (doors, steps, chimneys, signs).
    const isPart = !!tags['mapng:part']; const partBase = Math.max(0, Number.parseFloat(tags['mapng:part_base']) || 0);
    const base = zMax + partBase;
    // the walls reach down past the lowest ground: on a slope a skirt, so no
    // corner floats over the falling street
    const z0 = partBase > 0 ? base : zMin - (zMax - zMin > SKIRT_SLOPE_M ? SKIRT_M : FOUNDATION_M);
    if (isPart) { stats.details.parts = (stats.details.parts || 0) + 1; if (partBase > 0) { flatRoof(builder, ring, holes, base, 'concrete', [0.7, 0.7, 0.7], { down: true }); stats.details.raisedParts = (stats.details.raisedParts || 0) + 1; } }
    const eave = base + plan.eaveH;
    // Winter Wonderland: a string of lights in swags along the eaves of some buildings (more of the houses and shops),
    // on the full-detail tile only. Hung just outside the roof's edge (a pitched roof overhangs the wall), each wall
    // its own whole swags. Not on a part of a building mapped in parts, nor round a hall's long eaves.
    if (winterLights && !isPart) {
      stats.winterLights = stats.winterLights || { buildings: 0, strings: 0, metres: 0, asked: 0 };
      stats.winterLights.asked++;
      const kindOf = HOUSE_CLASSES.has(plan.cls) ? 'house' : SHOP_CLASSES.has(plan.cls) ? 'shop' : 'other';
      let perimeter = 0; let twice = 0;
      for (let i = 0; i < ring.length; i++) { const a = ring[i]; const b2 = ring[(i + 1) % ring.length]; perimeter += fastHypot(b2[0] - a[0], b2[1] - a[1]); twice += a[0] * b2[1] - b2[0] * a[1]; }
      if (perimeter <= EAVE_LIGHT_MAX_PERIMETER_M && hash01(seed, 'xmas') < EAVE_LIGHT_SHARE[kindOf]) {
        const out = (plan.roof && plan.roof !== 'flat' ? ROOF_OVERHANG_M : 0) + 0.06;
        const vRange = LIGHT_SWAGS[LIGHT_SWAG_NAMES[Math.floor(hash01(seed, 'xmasRow') * LIGHT_SWAG_NAMES.length)]];
        const sgn = twice >= 0 ? 1 : -1;   // (the outward side of a wall: to the right of a counter-clockwise ring's walk)
        let strings = 0;
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i]; const b2 = ring[(i + 1) % ring.length];
          const L = fastHypot(b2[0] - a[0], b2[1] - a[1]); if (L < 1e-6) continue;
          const nx = (sgn * (b2[1] - a[1])) / L; const ny = (-sgn * (b2[0] - a[0])) / L;
          const s = eaveSwag([a[0] + nx * out, a[1] + ny * out, eave - 0.03], [b2[0] + nx * out, b2[1] + ny * out, eave - 0.03], vRange);
          if (!s) continue;
          const q = s.pos; const u = s.uv;
          detailB.quad('xmasLights', [q[0], q[1], q[2]], [q[3], q[4], q[5]], [q[6], q[7], q[8]], [q[9], q[10], q[11]], [u[0], u[1]], [u[2], u[3]], [u[4], u[5]], [u[6], u[7]], [1, 1, 1]);
          strings++; stats.winterLights.metres += s.length;
        }
        if (strings) { stats.winterLights.buildings++; stats.winterLights.strings += strings; }
      }
    }
    // (no wooden plinth: concrete under wood)
    const plinthMat = plan.wall && plan.wallFamily !== 'siding' ? plan.wall : 'panel';
    const plinthTint = plan.wall && plan.wallFamily !== 'siding' ? plan.wallTint : [0.8, 0.8, 0.8];
    const rnd = (...k) => hash01(seed, ...k);
    // the ground under a wall's middle (from the footprint's corners)
    const groundNear = (pt) => {
      let best = zMin; let bd = Infinity;
      for (const q of projected) { const d = fastHypot(q[0] - pt[0], q[1] - pt[1]); if (d < bd && Number.isFinite(q[2])) { bd = d; best = q[2]; } }
      return best;
    };
    // passages through the building: the walls open over the road for the
    // ground floor's height
    const zOpen = base + Math.max(3.2, plan.floorH); const zOpenPassage = zOpen;
    // A wall standing in a tunnel's tube (a building mapped over the tunnel) starts on the tube's roof there.
    // one wall's runs: [[t0, t1, open, top]], the passages' openings and the tubes' together
    const rb = tubes?.length ? [Math.min(...ring.map((q) => q[0])), Math.max(...ring.map((q) => q[0])), Math.min(...ring.map((q) => q[1])), Math.max(...ring.map((q) => q[1]))] : null;
    const nearTubes = rb ? tubes.filter((t) => t.box[0] <= rb[1] && t.box[2] >= rb[0] && t.box[1] <= rb[3] && t.box[3] >= rb[2]) : [];
    const wallRuns = (a, b, passagesHere) => {
      const po = passagesHere ? passageOpenings(a, b, passages) : [];
      const to = nearTubes.length ? tubeOpenings(a, b, nearTubes, z0, eave) : [];
      if (!po.length && !to.length) return null;
      if (to.length) stats.details.overTunnels = (stats.details.overTunnels || 0) + to.length;
      const cuts = [...new Set([0, 1, ...po.flat(), ...to.flatMap((o) => [o[0], o[1]])])].sort((x, y) => x - y);
      const runs = [];
      for (let k = 0; k + 1 < cuts.length; k++) {
        const t0 = cuts[k]; const t1 = cuts[k + 1]; if (t1 - t0 < 1e-3) continue;
        const m = (t0 + t1) / 2;
        const inP = po.some((o) => m >= o[0] && m <= o[1]); const tu = to.filter((o) => m >= o[0] && m <= o[1]);
        const top = Math.max(inP ? zOpenPassage : -Infinity, ...tu.map((o) => o[2] + 0.05));
        const last = runs[runs.length - 1];
        const open = inP || tu.length > 0;
        if (last && last[2] === open && last[3] === top) last[1] = t1; else runs.push([t0, t1, open, open ? top : zOpenPassage]);
      }
      return { runs, passages: po.length };
    };
    // (a passage's road near this building: a whole lap's racing lines are many to test wall by wall)
    const ringBox = [Math.min(...ring.map((q) => q[0])), Math.max(...ring.map((q) => q[0])), Math.min(...ring.map((q) => q[1])), Math.max(...ring.map((q) => q[1]))];
    const passages = streets.passages.filter((p) => p.line.some((q) => q[0] > ringBox[0] - 300 && q[0] < ringBox[1] + 300 && q[1] > ringBox[2] - 300 && q[1] < ringBox[3] + 300));
    // (an archway into a courtyard: from the outer wall to the courtyard's)
    const crossings = passages.length ? passageCrossings(ring, passages, holes) : [];

    // one wall piece p..q (fractions t0..t1 of edge i), open below zOpen if `open`
    // (inner: a courtyard's wall, its windows as the street's, no shopfront)
    // (zOpenHere: the opening's top; over a tunnel's tube the tube's own, where that is higher)
    const wallPiece = (a, b, i, open, inner = false, zOpenHere = zOpenPassage) => {
      const zOpen = zOpenHere;
      if (!open) wallStrip(builder, plinthMat, a, b, z0, base, plinthTint);
      if (plan.band || plan.office) {
        const sheetMat = plan.office ? 'office' : 'facade';
        for (let fl = 0; fl < plan.floors; fl++) {
          const zb = base + fl * plan.floorH;
          const zt = fl === plan.floors - 1 ? eave : base + (fl + 1) * plan.floorH;
          if (open && zt <= zOpen + 0.01) continue;
          const zb2 = open ? Math.max(zb, zOpen) : zb;
          if (fl === 0 && plan.shopFloor && !open && !inner) bandFloor(builder, 'shop', BAND_SHOP, a, b, zb, zt, [1, 1, 1], seed, i, fl);
          else if (zb2 < zt) bandFloor(builder, sheetMat, plan.band, a, b, zb2, zt, plan.wallTint, seed, i, fl);
        }
      } else {
        // (a pub's or restaurant's masonry over its shop floor's windows)
        const shop = plan.shopFloor && !open && !inner && plan.kind === 'block';
        if (shop) bandFloor(builder, 'shop', BAND_SHOP, a, b, base, base + plan.floorH, [1, 1, 1], seed, i, 0);
        const wallFrom = open ? zOpen : shop ? base + plan.floorH : base;
        wallStrip(builder, plan.wall, a, b, wallFrom, eave, plan.wallTint);
        const lit = hash01(seed, 'lit') < (plan.use === 'hotel' || plan.use === 'motel' ? HOTEL_LIT_SHARE : HOUSE_LIT_SHARE);
        if (churchGlass && !open && !inner) stats.details.churchWindows = (stats.details.churchWindows || 0) + churchWindows(detailB, a, b, base, eave, { ...windowSheet, lit: hash01(seed, 'lit') < CHURCH_LIT_SHARE });
        if (plan.windows && !open) houseWindows(detailB, a, b, shop ? base + plan.floorH : base, shop ? plan.floors - 1 : plan.floors, plan.floorH, eave, lit ? WIN_UV : WIN_UV_DARK, plan.look, windowSheet ? { ...windowSheet, lit, litAt: (f, k) => hash01(seed, 'winLit', i, f, k) < LIT_ROOMS_SHARE } : null);
      }
    };
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]; const b = ring[(i + 1) % ring.length];
      if (fastHypot(b[0] - a[0], b[1] - a[1]) < 0.05) continue;
      const w = wallRuns(a, b, crossings.length > 0);
      if (!w) { wallPiece(a, b, i, false); continue; }
      const at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      for (const [t0, t1, open, top] of w.runs) wallPiece(at(t0), at(t1), i, open, false, top);
      stats.details.passages = (stats.details.passages || 0) + w.passages;
    }
    for (const c of crossings) passageInside(builder, c.p, c.q, c.half + 0.25, zMin, zOpen, 'concrete', [0.72, 0.71, 0.68]);
    // the courtyard's walls as the street's (their windows; a blank wall all
    // round read as a greenhouse's), open below a passage's top where an
    // archway comes through
    holes.forEach((hole, hi) => {
      for (let i = 0; i < hole.length; i++) {
        const a = hole[i]; const b = hole[(i + 1) % hole.length];
        if (fastHypot(b[0] - a[0], b[1] - a[1]) < 0.05) continue;
        const k = 1000 * (hi + 1) + i;
        const w = wallRuns(a, b, crossings.length > 0);
        if (!w) { wallPiece(a, b, k, false, true); continue; }
        const at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        for (const [t0, t1, open, top] of w.runs) wallPiece(at(t0), at(t1), k, open, true, top);
      }
    });

    const flat = plan.roof === 'flat' || !box;
    // a church whose footprint takes no gable whole: a gabled nave over its
    // largest rectangle, the aisles and halls round it flat (a flat-roofed
    // church read as a castle)
    const churchLike = (tags.amenity === 'place_of_worship' || WORSHIP_CLASSES.has(plan.cls)) && plan.cls !== 'mosque' && !['muslim'].includes(String(tags.religion || '').toLowerCase());
    const nave = flat && box && churchLike ? naveRect(ring, box) : null;
    if (flat) {
      flatRoof(builder, ring, holes, eave, plan.roofMat, plan.roofTint);
      if (nave) {
        pitchedRoof(builder, nave, eave + PARAPET_H, { ...plan, roof: 'gabled', pitch: 45, roofMat: 'roofSlate', roofTint: ROOF_TINTS.roofSlate[8] }, plan.wall || 'stone', SIDING_UV_M, detailB);
        stats.details.naves = (stats.details.naves || 0) + 1;
      }
    } else {
      const wallMat = plan.wall || 'stucco';
      if (parts) {
        // (a lid at the eaves under them all: what no part covers, a bay or a porch slab, is closed)
        flatRoof(builder, ring, holes, eave, plan.roofMat, plan.roofTint);
        pitchedRoof(builder, parts.main, eave, plan, wallMat, wallUvM(wallMat), detailB);
        // (a wing's roof is gabled at its outer end whatever the main roof is, its inner end under the main roof; a
        // wing that does not run in is hipped: its inner gable would stand as a bare wall over the main eaves)
        for (const w of parts.wings) pitchedRoof(builder, w, eave, { ...plan, roof: w.joined ? 'gabled' : 'hipped', pitch: w.pitch }, wallMat, wallUvM(wallMat), detailB);
        stats.details.crossGables = (stats.details.crossGables || 0) + parts.wings.length;
        stats.details.multiRoofs = (stats.details.multiRoofs || 0) + 1;
      } else if (skel) {
        // (no steeper than 38 degrees: every wall carries a slope, and a wide hall at a church's 45 stood too tall)
        skeletonRoofMesh(builder, skel, eave, Math.min(plan.pitch, SKELETON_MAX_PITCH_DEG), plan.roofMat, plan.roofTint, wallMat, plan.wallTint);
        if (skel.gables) stats.details.skeletonGables = (stats.details.skeletonGables || 0) + skel.gables;
        stats.details.skeletonRoofs = (stats.details.skeletonRoofs || 0) + 1;
      } else pitchedRoof(builder, box, eave, plan, wallMat, wallUvM(wallMat), detailB);
    }

    // ── details (buildingDetails.js) ──
    if (!isPart) {
    const worship = tags.amenity === 'place_of_worship' || WORSHIP_CLASSES.has(plan.cls);
    const religion = String(tags.religion || '').toLowerCase();
    const roofBox = parts ? parts.main : skel ? null : box;   // (the body the chimney stands on; none on a skeleton roof: it has no one ridge)
    // (a skeleton roof has no one ridge: its highest point, for what stands over it, a church's tower)
    const rise = roofBox && !flat ? Math.tan((plan.pitch * Math.PI) / 180) * (roofBox.width / 2) : skel && !flat ? Math.tan((Math.min(plan.pitch, SKELETON_MAX_PITCH_DEG) * Math.PI) / 180) * skel.maxD : 0;
    const crownMat = plan.band === BAND_BRICK ? 'brick' : (plan.wall || 'rendered');
    // a parapet with its coping on flat-roofed blocks (the facade carried up),
    // a string course under it near the camera
    const parapeted = flat && (plan.kind === 'block' || worship) && (plan.floors >= 2 || worship) && !plan.office && !holes.length && !plan.fort;
    if (parapeted) {
      parapet(builder, ring, eave, crownMat, plan.wallTint);
      stringCourse(detailB, ring, eave, crownMat, plan.wallTint.map((v) => Math.min(1, v * 1.08)));
      stats.details.parapets = (stats.details.parapets || 0) + 1;
    }
    // shopfronts along the walls that face a street (a restaurant's own
    // awnings, a pub's painted front)
    const shopLook = USE_SHOPFRONTS[plan.use] || {};
    if (plan.shopFloor) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]; const b = ring[(i + 1) % ring.length];
        const d = streets.facing(a, b);
        if (d === null || d > SHOP_STREET_M) continue;
        if (crossings.length && passageOpenings(a, b, passages).length) continue;
        stats.details.shopfronts = (stats.details.shopfronts || 0) + shopfronts(detailB, a, b, base + plan.floorH, (k1, k2) => rnd(plan.use ? 'useShop' : 'shop', plan.use ? 0 : i, k1, k2), shopLook);
      }
    }
    // hotels, pubs, restaurants and historic buildings: their front's details
    if (plan.use || plan.historic) {
      // (an unnamed small hotel building: a wing or an annex of one)
      const entranceHere = tags.name ? hotelMain.get(tags.name)?.f === f : area >= HOTEL_ANNEX_M2;
      const usage = useDetails(detailB, builder, { plan, ring, base, eave, flat, streets, crossings, passages, rnd, lat: c.lat, lon: c.lng, entranceHere });
      for (const [k, v] of Object.entries(usage.counts)) stats.details[k] = (stats.details[k] || 0) + v;
      props.push(...usage.props);
      if (plan.use) bump(stats.uses || (stats.uses = {}), plan.use);
      if (plan.historic) stats.details.historic = (stats.details.historic || 0) + 1;
    }
    // a garage's roll-up doors, on the wall facing the street (else its longest)
    if (tags.building === 'garage' || tags.building === 'garages') {
      let door = -1; let dmin = Infinity; let longest = -1; let lmax = 0;
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i]; const q = ring[(i + 1) % ring.length];
        const wl = fastHypot(q[0] - p[0], q[1] - p[1]);
        if (wl > lmax) { lmax = wl; longest = i; }
        const dd = streets.facing(p, q);
        if (dd !== null && dd < dmin && wl >= 2.9) { dmin = dd; door = i; }
      }
      const wall = door >= 0 ? door : longest;
      if (wall >= 0) {
        const n = garageDoors(detailB, ring[wall], ring[(wall + 1) % ring.length], base, { row: tags.building === 'garages' });
        if (n) stats.details.garageDoors = (stats.details.garageDoors || 0) + n;
      }
    }
    if (plan.kind === 'house') {
      // the entrance on the wall facing the nearest street
      let door = -1; let dmin = Infinity;
      for (let i = 0; i < ring.length; i++) {
        const d = streets.facing(ring[i], ring[(i + 1) % ring.length]);
        if (d !== null && d < dmin) { dmin = d; door = i; }
      }
      if (door >= 0) {
        const a = ring[door]; const b = ring[(door + 1) % ring.length];
        const style = rnd('entrance') < 0.65 ? plan.entrance : 'steps';
        const wallL = fastHypot(b[0] - a[0], b[1] - a[1]);
        // (the ground before the street in front of the entrance's stretch)
        const room = streets.clearance(a, b, wallL * 0.2, wallL * 0.8);
        const built = entrance(detailB, a, b, base, groundNear([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]), style, flat ? 'roofFlat' : plan.roofMat, plan.roofTint, (...k) => rnd('ent', ...k), { room, props });
        if (built) stats.details[built] = (stats.details[built] || 0) + 1;
        if (built && globalThis.__MAPNG_BLD_DEBUG) globalThis.__MAPNG_BLD_DEBUG({ kind: built, at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], out: [(b[1] - a[1]) / fastHypot(b[0] - a[0], b[1] - a[1]), -(b[0] - a[0]) / fastHypot(b[0] - a[0], b[1] - a[1])], id: f.id });
      }
      if (!flat && roofBox && rnd('chimney') < plan.chimneyShare) {
        chimney(detailB, roofBox, eave, rise, plan.wall || 'stucco', plan.wallTint, (...k) => rnd('chim', ...k));
        stats.details.chimneys = (stats.details.chimneys || 0) + 1;
      }
    }
    // roof plant on big flat roofs; water tanks on mid-rises where they stand
    // (none on a container, a greenhouse or a ruin: plant units stood on a shipping container's lid)
    if (flat && box && area >= ROOF_PLANT_M2 && plan.kind !== 'house' && !worship && !plan.fort && !plan.bare) {
      const tanks = plan.tanks && plan.floors >= 4 && plan.floors <= 20 && !plan.office && rnd('tank') < 0.3;
      stats.details.roofPlant = (stats.details.roofPlant || 0) + roofPlant(detailB, ring, box, eave, area, crownMat, plan.wallTint, {
        tanks,
        // (the water tank: Johnson Valley's, the game's own)
        onTank: (c, z, yaw) => props.push({ shape: 'waterTank', x: c[0], y: c[1], z, yaw }),
      }, (...k) => rnd('plant', ...k));
    }
    // castles and forts: battlements round the wall top, a fort's sentry
    // boxes on its bastions' points (and the cordon under its parapet), a
    // castle's round towers on its corners, a gate toward the street
    if (plan.fort) {
      const bm = BATTLEMENTS[plan.fort];
      stats.details.merlons = (stats.details.merlons || 0) + battlements(builder, ring, eave, plan.wall, plan.wallTint, bm);
      // (a castle's towers on its outline's hull corners: towers mapped into the outline are clusters of short edges)
      const corners = (plan.fort === 'fortress' ? salientCorners(ring, FORT_POINT_DEG) : castleCorners(ring, CASTLE_CORNER_DEG, Math.max(2, 0.08 * Math.sqrt(area))))
        .filter((c) => c.arms >= (plan.fort === 'fortress' ? 4 : 6))
        .sort((p, q) => p.inside - q.inside).slice(0, FORT_CORNERS_MAX);
      if (plan.fort === 'fortress') {
        stringCourse(detailB, ring, eave, plan.wall, plan.wallTint.map((v) => Math.min(1, v * 1.06)));
        for (const c of corners) sentryBox(detailB, c, eave, plan.wall, plan.wallTint);
        stats.details.sentryBoxes = (stats.details.sentryBoxes || 0) + corners.length;
      } else {
        const coned = rnd('fortCone') < 0.35;
        const r0 = Math.max(2.2, Math.min(4.5, 0.08 * Math.sqrt(area), corners.length ? Math.min(...corners.map((c) => c.arms)) * 0.3 : 4.5));
        for (const c of corners) {
          // (a round tower mapped into the outline: ours stands on it, its size)
          const t = mappedTower(ring, c, r0 * 2.5);
          cornerTower(builder, c, z0, eave, plan.wall, plan.wallTint, 'roofSlate', ROOF_TINTS.roofSlate[8], t ? { r: Math.max(2.2, Math.min(7, t.r + 0.1)), cone: coned, centre: t.centre } : { r: r0, cone: coned });
        }
        stats.details.cornerTowers = (stats.details.cornerTowers || 0) + corners.length;
      }
      // the gate: on the wall nearest a street (the longest wall if none faces
      // one); none where a road already passes through the walls
      let gate = -1; let best = crossings.length ? -Infinity : Infinity;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]; const b = ring[(i + 1) % ring.length];
        const L = fastHypot(b[0] - a[0], b[1] - a[1]);
        if (L < 7) continue;
        const d = streets.facing(a, b);
        const score = d === null ? 1000 - L : d;
        if (score < best) { best = score; gate = i; }
      }
      if (gate >= 0 && fortGate(detailB, ring[gate], ring[(gate + 1) % ring.length], Math.min(groundNear(ring[gate]), groundNear(ring[(gate + 1) % ring.length])), plan.wall, plan.wallTint)) stats.details.gates = (stats.details.gates || 0) + 1;
      stats.details.forts = (stats.details.forts || 0) + 1;
    }
    // places of worship: their tower or dome, seen from afar
    if (worship && box) {
      if (religion === 'muslim' || plan.cls === 'mosque') { mosque(builder, ring, box, eave, plan.wall || 'stucco', plan.wallTint, (...k) => rnd('mosque', ...k)); stats.details.domes = (stats.details.domes || 0) + 1; }
      else if (!religion || religion === 'christian') {
        churchTower(builder, nave || box, eave, nave ? Math.tan(Math.PI / 4) * nave.width / 2 : rise, plan.wall || 'stone', plan.wallTint, plan.roofMat === 'roofFlat' ? 'roofSlate' : plan.roofMat, plan.roofTint, (...k) => rnd('tower', ...k), ring, { atBoxEnd: !!nave });
        stats.details.towers = (stats.details.towers || 0) + 1;
        if (globalThis.__MAPNG_BLD_DEBUG) globalThis.__MAPNG_BLD_DEBUG({ kind: 'tower', at: [box.cx, box.cy], out: [0, 0], id: f.id, tags });
      }
    }

    }   // (details: not on a part)
    count++;
    bump(stats.kinds, plan.kind);
    bump(stats.classes, plan.cls);
    bump(stats.roofs, plan.roof === 'flat' || !box ? 'flat' : plan.roof);
    bump(stats.walls, plan.band || plan.office ? (plan.office ? 'office' : 'facade') : plan.wall);
    for (const [acc, v] of [[stats.floors, plan.floors], [stats.height, plan.eaveH]]) {
      acc.min = Math.min(acc.min, v); acc.max = Math.max(acc.max, v); acc.sum += v;
    }
    stats.groundSpread.max = Math.max(stats.groundSpread.max, zMax - zMin);
    if (zMax - zMin > 3) stats.groundSpread.over3m++;
    if (plan.shopFloor) stats.shopFronts++;
    if (plan.office) stats.offices++;
    if (holes.length) stats.withHoles++;
    if (++tile.inBatch >= MESH_BATCH) flushTile(tile);
  }
  if (part === 'buildings') return finish();
  // (the extras in two independent halves, for two worker threads: the
  // water (fountains, pools), then the fields (pitches, stands, racetracks,
  // floodlights), which depend on each other)
  if (part === 'fields') return fieldExtras();
  // fountains: basins, bowls and jets from the fountain library (services/fountains.js)
  const fountainKinds = {};
  for (const fo of planFountains(features, project)) {
    if (!mine(fo.ring || [fo.centre])) continue;
    const tile = tileFor(fo.ring || [fo.centre]);
    const built = buildFountain(new TeeBuilder(tile.fullB, tile.liteB), tile.fullB, fo, streets);
    if (!built) continue;
    bump(fountainKinds, built);
    if (++tile.inBatch >= MESH_BATCH) flushTile(tile);
  }
  if (Object.keys(fountainKinds).length) stats.details.fountains = fountainKinds;
  // swimming pools (services/pools.js; their terrain squares opened by the exporter)
  const poolKinds = {};
  const poolShapes = {};
  for (const p of planPools(features, project, { squareSize, groundAt })) {
    if (!mine(p.ring)) continue;
    if (p.shape) bump(poolShapes, p.shape);
    const tile = tileFor(p.ring);
    const built = buildPool(new TeeBuilder(tile.fullB, tile.liteB), tile.fullB, p);
    if (!built) continue;
    bump(poolKinds, built);
    if (++tile.inBatch >= MESH_BATCH) flushTile(tile);
  }
  if (Object.keys(poolKinds).length) { stats.details.pools = poolKinds; stats.details.poolShapes = poolShapes; }
  // dams (services/dams.js): concrete over the gap the elevation data left
  const dams = [];
  // (the exporter's plan when it has one: the roads were pinned to its crests)
  if (groundAt) {
    for (const d of damsPlanned) {
      if (!mine(d.ring)) continue;
      const tile = tileFor(d.ring);
      if (!buildDam(new TeeBuilder(tile.fullB, tile.liteB), d, groundAt)) continue;
      dams.push({ name: d.name, crest: Math.round(d.crest * 10) / 10, gap: Math.round(d.gap) });
      if (++tile.inBatch >= MESH_BATCH) flushTile(tile);
    }
  }
  if (dams.length) stats.details.dams = dams;
  if (part === 'water') return finish();
  return fieldExtras();

  function fieldExtras() {
  // sports fields and the stands beside them (services/sportsFields.js)
  const pitchKinds = {};
  const pitches = planPitches(features, project, { groundAt, drape });
  for (const p of pitches) {
    if (!mine(p.ring)) continue;
    const tile = tileFor(p.ring);
    p.props = props;   // (the game's own fence pieces round a court)
    const built = buildPitch(new TeeBuilder(tile.fullB, tile.liteB), tile.fullB, p);
    if (!built) continue;
    bump(pitchKinds, built);
    if (++tile.inBatch >= MESH_BATCH) flushTile(tile);
  }
  if (Object.keys(pitchKinds).length) stats.details.pitches = pitchKinds;
  const seatKinds = {};
  // (a stand by a racetrack faces the track: its nearest raceway point)
  const trackLines = raceways.filter((c) => c.highway === 'raceway' && c.nodes?.length >= 2);
  const faceTo = trackLines.length ? (x, y) => {
    let best = null;
    for (const r of trackLines) for (let i = 0; i + 1 < r.nodes.length; i++) {
      const a = r.nodes[i]; const b = r.nodes[i + 1]; const dx = b[0] - a[0]; const dy = b[1] - a[1];
      const u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      const q = [a[0] + dx * u, a[1] + dy * u]; const d = fastHypot(q[0] - x, q[1] - y);
      if (!best || d < best.d) best = { d, q };
    }
    return best?.q || null;
  } : null;
  // (no stand on a racing surface, or close enough to shut a car in)
  const raceCells = new Map(); const RACE_CELL_M = 16; const RACE_CLEAR_M = 2.5;
  for (const c of trackLines) {
    const pad = (c.half || 6) + RACE_CLEAR_M;
    for (let i = 0; i + 1 < c.nodes.length; i++) {
      const a = c.nodes[i]; const b = c.nodes[i + 1]; const n = Math.ceil(fastHypot(b[0] - a[0], b[1] - a[1]) / RACE_CELL_M) + 1;
      for (let k = 0; k <= n; k++) {
        const x = a[0] + ((b[0] - a[0]) * k) / n; const y = a[1] + ((b[1] - a[1]) * k) / n;
        for (let cx = Math.floor((x - pad) / RACE_CELL_M); cx <= Math.floor((x + pad) / RACE_CELL_M); cx++) for (let cy = Math.floor((y - pad) / RACE_CELL_M); cy <= Math.floor((y + pad) / RACE_CELL_M); cy++) {
          const key = `${cx},${cy}`; const list = raceCells.get(key);
          if (!list) raceCells.set(key, [[a, b, pad]]); else if (list[list.length - 1][0] !== a) list.push([a, b, pad]);
        }
      }
    }
  }
  const onRacing = raceCells.size ? (x, y) => (raceCells.get(`${Math.floor(x / RACE_CELL_M)},${Math.floor(y / RACE_CELL_M)}`) || []).some(([a, b, pad]) => {
    const dx = b[0] - a[0]; const dy = b[1] - a[1];
    const u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return fastHypot(a[0] + dx * u - x, a[1] + dy * u - y) < pad;
  }) : null;
  const seating = planSeating(features, project, pitches, { groundAt, faceTo, keepOff: onRacing });
  for (const st of seating) {
    if (!mine(st.ring)) continue;
    const tile = tileFor(st.ring);
    bump(seatKinds, buildSeating(new TeeBuilder(tile.fullB, tile.liteB), tile.fullB, st));
    if (++tile.inBatch >= MESH_BATCH) flushTile(tile);
  }
  if (Object.keys(seatKinds).length) stats.details.seating = seatKinds;
  // racetracks: the fittings along the drawn raceways, their surface outlines (services/racetracks.js)
  if (drape) {
    const racing = {};
    const rws = planRaceways(raceways);
    const blocked = carriagewayTest(rws);
    // (the stands' middles: a drag strip starts at the end nearer them)
    const spectators = features.filter((f) => ['grandstand', 'bleachers'].includes(f.tags?.building) && f.geometry?.length)
      .map((f) => { const r = f.geometry.map((q) => project(q.lat, q.lng)); return [r.reduce((a, q) => a + q[0], 0) / r.length, r.reduce((a, q) => a + q[1], 0) / r.length]; });
    for (const rw of rws) {
      if (!mine(rw.nodes)) continue;
      const tile = tileFor(rw.nodes.map((q) => [q[0], q[1]]));
      const st = buildRaceway(new TeeBuilder(tile.fullB, tile.liteB), tile.fullB, rw, { drapeAt: drape.drapeAt, others: rws.filter((o) => o !== rw), blocked, spectators, roads: gateRoads });
      bump(racing, rw.kind);
      (stats.trackGates ||= []).push(...st.gates);
      delete st.gates;
      // (the game's own walls, tyre walls and light trees: placed objects)
      props.push(...st.props);
      delete st.props;
      for (const [k, v] of Object.entries(st)) if (v) racing[`${k}`] = (racing[k] || 0) + v;
      if (++tile.inBatch >= MESH_BATCH) flushTile(tile);
    }
    for (const a of planRacewayAreas(features, project)) {
      if (!mine(a.ring)) continue;
      const tile = tileFor(a.ring);
      drapedMesh(tile.fullB, a.surface === 'dirt' ? 'dirt' : 'roofFlat', a.ring, [], (x, y) => drape.drapeAt(x, y) + 0.02, () => (a.surface === 'dirt' ? [0.72, 0.52, 0.38] : [0.45, 0.45, 0.46]), drape.grid);
      bump(racing, 'surfaceAreas');
      if (++tile.inBatch >= MESH_BATCH) flushTile(tile);
    }
    if (Object.keys(racing).length) stats.details.racing = racing;
    // floodlights (services/sportsLights.js): poles stand clear of fields,
    // stands, buildings, the track and the roads
    if (pitches.length || rws.length) {
      const boxed = (ring) => { let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity; for (const q of ring) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); } return { ring, x0, y0, x1, y1 }; };
      const solid = [...pitches.map((p) => boxed(p.ring)), ...seating.map((st) => boxed(st.ring))];
      // (a stadium's outline wraps the whole venue, and isn't drawn)
      for (const f of features) if (f?.type === 'building' && f.tags?.building !== 'stadium' && f.geometry?.length >= 3) solid.push(boxed(f.geometry.map((q) => project(q.lat, q.lng))));
      const onRoad = pitches.find((p) => p.onRoad)?.onRoad;
      const margin = 1.5;
      const free = (x, y) => !blocked(x, y, { nodes: null }, 0) && !onRoad?.(x, y)
        && !solid.some((b) => x > b.x0 - margin && x < b.x1 + margin && y > b.y0 - margin && y < b.y1 + margin && inRingXY(x, y, b.ring));
      stats.lightPlan = {
        poles: [...planFieldPoles(pitches, seating, free), ...planTrackPoles(rws, free, { startFirst: (rw) => dragStartFirst(rw, rws.filter((o) => o !== rw), spectators) })],
        stands: planStandLights(seating),
      };
    }
  }
  return finish();
  }
}
