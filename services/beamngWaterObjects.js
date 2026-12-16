// The level's water objects: lakes and ponds as WaterBlocks, the sea, pools, rivers, and their templates.
// Moved out of exportBeamNGLevel.js unchanged.
import { planPools, poolWaterBlocks, POOL_WATER_BLOCK } from './pools.js';
import { planFountains, fountainWaterBlocks } from './fountains.js';
import { streetIndex } from './buildingDetails.js';
import { planLakes, planRivers } from './beamngWater.js';
import { planSeaBlocks, clipRiverNodes, clipLakeTile, splitLakeTile } from './beamngWaterClip.js';
import { geoToWorldPoint, terrainGroundAt } from './terrainLookup.js';
import { getWaterProfile } from './beamngBiomeCatalog.js';
import { fastHypot } from './fastMath.js';
import {
  roundTo, BEAMNG_EXPORT_SERVICE_LOG, getTerrainHeightAtWorldXY, generatePersistentId, clamp,
} from './beamngExportBase.js';

const LAKE_BLOCK_DEPTH_M = 6;

const WATER_BLOCK_TEMPLATE = {
  class: 'WaterBlock',
  Foam: [{}, {}],
  'Ripples (texture animation)': [
    { rippleDir: [0, 1], rippleMagnitude: 0.8, rippleSpeed: 0.03, rippleTexScale: [12, 12] },
    { rippleDir: [0, 1], rippleSpeed: 0.09, rippleTexScale: [6, 6] },
    { rippleDir: [0.7, -0.7], rippleMagnitude: 1, rippleSpeed: 0.012, rippleTexScale: [3, 3] },
  ],
  'Waves (vertex undulation)': [
    { waveDir: [0, 1], waveMagnitude: 0.2, waveSpeed: 1 },
    { waveDir: [0.707, 0.707], waveMagnitude: 0.2, waveSpeed: 1 },
    { waveDir: [0.5, 0.86], waveMagnitude: 0.2, waveSpeed: 1 },
  ],
  baseColor: [44, 74, 60, 255],
  clarity: 0.12,
  underwaterColor: [52, 78, 58, 240],
  cubemap: 'cubemap_italy_reflection',
  depthGradientMax: 30,
  depthGradientTex: '/assets/materials/tileable/water/depthcolor_ramp/depthcolor_ramp_italy_muddy_b.png',
  foamAmbientLerp: 1.29999995,
  foamMaxDepth: 0.150000006,
  foamRippleInfluence: 0.0149999997,
  foamTex: '/assets/materials/tileable/water/water_effects/foam2_b.color.dds',
  // (power 6, not Italy quarry's 20: at 20 the sky showed only at grazing angles, and from a driver's height every
  // lake and pond read as a matte sheet of colour; checked in game, 2026-11-24. West Coast USA's lake: 0.1 / 10)
  fresnelBias: 0.12,
  fresnelPower: 6,
  fullReflect: false,
  // No occlusion query: the game keeps one for every water object to skip its planar reflection when the water is
  // out of sight, and MapNG's lakes and rivers have no planar reflection (fullReflect off). A level with 11,301 of
  // them (9,171 lake tiles over the backdrop) ran a BeamNG developer's Direct3D 12 build out of queries: its pool
  // holds 8,192, and the console filled with "occlusion query ring exhausted" (2026-11-13).
  useOcclusionQuery: false,
  gridElementSize: 1,
  gridSize: 1,
  overallRippleMagnitude: 0.6,
  overallWaveMagnitude: 0,
  reflectivity: 0.8,
  rippleTex: '/assets/materials/tileable/water/water_effects/ripple_nm.normal.dds',
  specularPower: 200,
  waterFogDensity: 1,
  waterFogDensityOffset: 0.1,
  wetDarkening: 0.5,
  wetDepth: 0.2,
};

// Still water by kind (beamngWater.js stillWaterKind), over the template and the biome's look: a reservoir deep and
// blue, a pond green and murky, a stormwater basin or a wastewater tank brown and still, a reflecting pool clear and
// mirror-calm, a lagoon turquoise, a salt pan pale (the user, 2026-11-24: every kind looked the same). Colours and
// ramps after the official levels' own water (Italy's quarry, East Coast's swamp, Industrial's creek, Gridmap's lake)
// and the game's shared ramps in /assets/materials/tileable/water/depthcolor_ramp/. A plain lake keeps the biome's look.
export const STILL_WATER_LOOKS = {
  reservoir: { baseColor: [24, 62, 96, 255], underwaterColor: [30, 60, 80, 240], clarity: 0.2, depthGradientTex: '/assets/materials/tileable/water/depthcolor_ramp/depthcolor_ramp_b.png', depthGradientMax: 40, overallRippleMagnitude: 0.8, waterFogDensity: 0.7 },
  pond: { baseColor: [58, 74, 38, 255], underwaterColor: [50, 62, 36, 245], clarity: 0.06, depthGradientTex: '/assets/materials/tileable/water/depthcolor_ramp/depthcolor_ramp_mud1_b.png', depthGradientMax: 6, overallRippleMagnitude: 0.25, waterFogDensity: 1.6, reflectivity: 0.6 },
  basin: { baseColor: [82, 72, 46, 255], underwaterColor: [70, 60, 40, 250], clarity: 0.04, depthGradientTex: '/assets/materials/tileable/water/depthcolor_ramp/mud_depthcolor_ramp_b.png', depthGradientMax: 4, overallRippleMagnitude: 0.15, waterFogDensity: 2 },
  wastewater: { baseColor: [92, 86, 64, 255], underwaterColor: [80, 75, 55, 250], clarity: 0.03, depthGradientTex: '/assets/materials/tileable/water/depthcolor_ramp/mud_depthcolor_ramp_b.png', depthGradientMax: 4, overallRippleMagnitude: 0.1, reflectivity: 0.35, waterFogDensity: 2.5, specularPower: 60 },
  reflecting_pool: { baseColor: [36, 52, 60, 255], underwaterColor: [40, 60, 70, 200], clarity: 0.45, depthGradientTex: '/assets/materials/tileable/water/depthcolor_ramp/depthcolor_ramp_b.png', depthGradientMax: 2, overallRippleMagnitude: 0.03, reflectivity: 1, fresnelBias: 0.3, fresnelPower: 8, specularPower: 600 },
  lagoon: { baseColor: [28, 118, 122, 255], underwaterColor: [40, 110, 110, 220], clarity: 0.35, depthGradientTex: '/assets/materials/tileable/water/depthcolor_ramp/depthcolor_ramp_tropical_b.png', depthGradientMax: 12, overallRippleMagnitude: 0.7 },
  moat: { baseColor: [46, 68, 42, 255], underwaterColor: [44, 58, 38, 245], clarity: 0.07, depthGradientTex: '/assets/materials/tileable/water/depthcolor_ramp/depthcolor_ramp_mud1_b.png', depthGradientMax: 5, overallRippleMagnitude: 0.2, waterFogDensity: 1.4 },
  fishpond: { baseColor: [52, 82, 40, 255], underwaterColor: [48, 70, 38, 245], clarity: 0.05, depthGradientTex: '/assets/materials/tileable/water/depthcolor_ramp/depthcolor_ramp_mud1_b.png', depthGradientMax: 3, overallRippleMagnitude: 0.3, waterFogDensity: 1.6 },
  // (pale: the small-island ramp it had is blue, and with a mirror's reflectivity the sky made it blue water)
  salt_pool: { baseColor: [200, 186, 176, 255], underwaterColor: [190, 176, 166, 220], clarity: 0.2, depthGradientTex: '/assets/materials/tileable/water/depthcolor_ramp/depthcolor_ramp_mud1_b.png', depthGradientMax: 2, overallRippleMagnitude: 0.1, reflectivity: 0.45 },
  river: { depthGradientTex: '/assets/materials/tileable/water/depthcolor_ramp/depthcolor_ramp_italy_rivers_b.png', depthGradientMax: 6, overallRippleMagnitude: 0.8 },
};

const WATER_PLANE_TEMPLATE = {
  class: 'WaterPlane',
  Foam: [
    { foamDir: [0, 1], foamSpeed: 0.01 },
    { foamDir: [0, -1], foamOpacity: 5, foamSpeed: 0.01, foamTexScale: [4, 4] },
  ],
  'Ripples (texture animation)': [
    { rippleDir: [0, -1], rippleMagnitude: 0.5, rippleSpeed: 0.008, rippleTexScale: [12, 12] },
    { rippleDir: [0.707, 0.707], rippleMagnitude: 0.5, rippleSpeed: 0.05, rippleTexScale: [2, 2] },
    { rippleDir: [-0.5, 0.86], rippleMagnitude: 0.35, rippleSpeed: 0.003, rippleTexScale: [120, 120] },
  ],
  'Waves (vertex undulation)': [
    { waveDir: [0, -1], waveMagnitude: 0.5, waveSpeed: 1 },
    { waveDir: [0.25, 0.2], waveMagnitude: 0.2, waveSpeed: 2 },
    { waveDir: [0.1, -0.7], waveMagnitude: 0.2, waveSpeed: 3 },
  ],
  baseColor: [253, 254, 254, 0],
  clarity: 0.25,
  depthGradientMax: 70,
  distortEndDist: 10,
  distortFullDepth: 5.5,
  distortStartDist: 0,
  foamAmbientLerp: 1,
  foamMaxDepth: 0.35,
  foamRippleInfluence: 0.005,
  fresnelBias: -0.1,
  fresnelPower: 0.8,
  gridSize: 100,
  overallFoamOpacity: 3.5,
  overallRippleMagnitude: 1,
  overallWaveMagnitude: 0.15,
  reflectDetailAdjust: 0,
  reflectMaxRateMs: 20,
  reflectivity: 0.2,
  specularPower: 210,
  underwaterColor: [60, 223, 254, 253],
  viscosity: 0.001,
  waterFogDensity: 0.8,
  waterFogDensityOffset: 0.1,
  wetDarkening: 0.15,
  wetDepth: 0.5,
};

// Rivers styled like the stock maps' and BeamNG.Earth's (sea.lua RIVER_LOOK):
// no foam (white fringes at every shallow edge), small waves, fresh water
// greener and browner than the sea; ripple tiles longer along the river than
// across (the texture runs along the spline), their speeds set from the flow.
const RIVER_TEMPLATE = {
  class: 'River',
  Foam: [{}, {}],
  'Ripples (texture animation)': [
    { rippleDir: [0, 1], rippleMagnitude: 1, rippleSpeed: 0.3, rippleTexScale: [2, 4] },
    { rippleDir: [0.2, 1], rippleMagnitude: 1, rippleSpeed: 0.06, rippleTexScale: [5, 10] },
    { rippleDir: [-0.2, 1], rippleMagnitude: 0.3, rippleSpeed: 0.006, rippleTexScale: [20, 40] },
  ],
  'Waves (vertex undulation)': [
    { waveDir: [0, 1], waveMagnitude: 0.1, waveSpeed: 2 },
    { waveDir: [0.707, 0.707], waveMagnitude: 0.1, waveSpeed: 1 },
    { waveDir: [0.5, 0.86], waveMagnitude: 0.1, waveSpeed: 2 },
  ],
  baseColor: [44, 74, 60, 255],
  clarity: 0.12,
  cubemap: 'cubemap_ocean_reflection',
  depthGradientMax: 6,
  depthGradientTex: '/assets/materials/tileable/water/depthcolor_ramp/depthcolor_ramp_italy_rivers_b.png',
  flowMagnitudePhysics: 1.2,
  foamMaxDepth: 0.1,
  foamRippleInfluence: 0.05,
  foamTex: '/assets/materials/tileable/water/water_effects/foam_b.color.dds',
  fresnelBias: 0,
  fresnelPower: 3,
  fullReflect: false,
  useOcclusionQuery: false,   // (as the lake tiles: no planar reflection to skip)
  lowLODDistance: 120,
  overallFoamOpacity: 0,
  overallRippleMagnitude: 1.2,
  overallWaveMagnitude: 0.05,
  reflectDetailAdjust: -2,
  reflectMaxRateMs: 10,
  reflectivity: 0.3,
  rippleTex: '/assets/materials/tileable/water/water_effects/ripple3_nm.normal.dds',
  subdivideLength: 4,
  underwaterColor: [52, 78, 58, 240],
  waterFogDensity: 0.4,
  waterFogDensityOffset: 0.1,
  wetDarkening: 0.3,
  wetDepth: 0.5,
};

/**
 * Lake WaterBlocks: rectangles covering each standing-water outline at the
 * lake's level (services/beamngWater.js planLakes). A WaterBlock's surface is
 * at its position; its volume reaches scale.z / 2 below.
 */
/**
 * The swimming pools' and fountains' water: WaterBlocks in each one's frame,
 * reaching under its coping or rim (services/pools.js, fountains.js), all
 * with the pools' look (clear, pale blue, slow ripples).
 */
export function buildPoolWaterObjects(terrainData, squareSize, biome, stats = {}) {
  const waterProfile = getWaterProfile(biome);
  const features = terrainData.osmFeatures || [];
  const project = (lat, lng) => geoToWorldPoint(lat, lng, terrainData, squareSize, 0);
  const pools = planPools(features, project, { squareSize, groundAt: terrainGroundAt(terrainData, squareSize) });
  const fountains = planFountains(features, project);
  const streets = fountains.some((f) => f.kind === 'wall') ? streetIndex(features, project) : null;
  const { rippleSpeeds, ...look } = POOL_WATER_BLOCK;
  const out = [];
  const add = (b, name) => {
    const block = {
      ...structuredClone(WATER_BLOCK_TEMPLATE),
      cubemap: waterProfile.waterCubemap,
      foamTex: waterProfile.waterFoamTex,
      rippleTex: waterProfile.waterRippleTex,
      ...structuredClone(look),
      // (never over the block's own width: the game reads gridSize as the grid's element size too, and a fountain's
      // strips under a metre wide each logged "gridElementSize 1 is larger than scale", hundreds a level)
      gridSize: Math.min(Math.max(1, Math.floor(Math.min(100, b.sx, b.sy))), roundTo(Math.min(b.sx, b.sy), 3)),
      gridElementSize: roundTo(clamp(Math.min(b.sx, b.sy) / 32, 0.05, 4), 2),
      name,
      persistentId: generatePersistentId(),
      __parent: 'Water',
      position: [roundTo(b.cx, 3), roundTo(b.cy, 3), roundTo(b.z, 3)],
      // (the block's x along its rectangle)
      rotationMatrix: [roundTo(b.u[0], 6), roundTo(b.u[1], 6), 0, roundTo(-b.u[1], 6), roundTo(b.u[0], 6), 0, 0, 0, 1],
      scale: [roundTo(b.sx, 3), roundTo(b.sy, 3), roundTo(b.depth * 2, 2)],
    };
    block['Ripples (texture animation)'] = block['Ripples (texture animation)'].map((r, j) => ({ ...r, rippleSpeed: rippleSpeeds[j] ?? r.rippleSpeed }));
    out.push(block);
  };
  pools.forEach((p, k) => poolWaterBlocks(p).forEach((b, i) => add(b, `pool_${k}_${i}`)));
  const poolBlocks = out.length;
  fountains.forEach((f, k) => fountainWaterBlocks(f, streets).forEach((b, i) => add(b, `fountain_${k}_${i}`)));
  Object.assign(stats, { pools: pools.length, poolBlocks, fountains: fountains.length, fountainBlocks: out.length - poolBlocks });
  return out;
}

export function buildWaterBlockObjects(terrainData, squareSize, biome, stats = {}, dryZones = [], plan = null) {
  const waterProfile = getWaterProfile(biome);
  const { tiles, stats: lakeStats } = plan || planLakes({
    features: terrainData.osmFeatures || [],
    toWorld: (lat, lng) => geoToWorldPoint(lat, lng, terrainData, squareSize, 0),
    heightAt: (x, y) => getTerrainHeightAtWorldXY(x, y, terrainData, squareSize),
  });
  Object.assign(stats, lakeStats);
  // over a tunnel: no deeper than its roof, none over its trench
  stats.clippedOverTunnels = 0;
  // (deep enough to reach the lake's bed under it: carveLakeBeds digs real
  // depths now, and a block shallower than its bed left dry water under it)
  const bedDepth = (tile) => {
    let low = Infinity;
    for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) {
      const g = getTerrainHeightAtWorldXY(tile.cx + (i / 6 - 0.5) * tile.sx, tile.cy + (j / 6 - 0.5) * tile.sy, terrainData, squareSize);
      if (Number.isFinite(g)) low = Math.min(low, g);
    }
    return Number.isFinite(low) ? Math.max(LAKE_BLOCK_DEPTH_M, Math.ceil(tile.z - low + 1)) : LAKE_BLOCK_DEPTH_M;
  };
  // (a long strip cut where a tunnel's trench or tube crosses it, not left out whole)
  const pieces = dryZones?.length ? tiles.flatMap((tile) => splitLakeTile(tile, dryZones)) : tiles;
  stats.splitForTunnels = pieces.length - tiles.length;
  // (each kind's look: the count of tiles per kind, for the log)
  stats.byKind = {};
  for (const t of pieces) stats.byKind[t.kind || 'lake'] = (stats.byKind[t.kind || 'lake'] || 0) + 1;
  stats.droppedOverTunnels = 0; stats.droppedAt = [];
  return pieces.map((tile) => { const want = bedDepth(tile); const why = {}; return { tile, want, why, depth: clipLakeTile(tile, want, dryZones, why) }; })
    .filter(({ depth, tile, why }) => {
      if (depth > 0) return true;
      // (for the log: where a tunnel kept the water out, and the water's level there)
      stats.droppedOverTunnels++;
      const z = why.zone;
      const by = !z ? '' : z.top === Infinity ? `, an open trench, road at ${z.road?.toFixed(2)} m` : `, a tube, road at ${z.road?.toFixed(2)} m, roof ${z.top.toFixed(2)} m`;
      if (stats.droppedAt.length < 8) stats.droppedAt.push(`(${Math.round(tile.cx)}, ${Math.round(tile.cy)}) ${Math.round(tile.sx)}x${Math.round(tile.sy)} m, water at ${tile.z.toFixed(2)} m${by}`);
      return false;
    })
    .map(({ tile, depth, want }, index) => {
      if (depth < want) stats.clippedOverTunnels++;
      stats.deepestBlock = Math.max(stats.deepestBlock || 0, depth);
      return { tile, depth, index };
    })
    .map(({ tile, depth, index }) => Object.defineProperty({
    ...structuredClone(WATER_BLOCK_TEMPLATE),
    cubemap: waterProfile.waterCubemap,
    depthGradientTex: waterProfile.waterDepthGradientTex,
    foamTex: waterProfile.waterFoamTex,
    rippleTex: waterProfile.waterRippleTex,
    ...(STILL_WATER_LOOKS[tile.kind] || {}),
    gridSize: Math.max(1, Math.floor(Math.min(100, tile.sx, tile.sy))),
    gridElementSize: roundTo(clamp(Math.min(tile.sx, tile.sy) / 32, 0.5, 4), 2),
    name: `lake_${tile.lake}_${index}`,
    persistentId: generatePersistentId(),
    __parent: 'Water',
    position: [roundTo(tile.cx, 3), roundTo(tile.cy, 3), roundTo(tile.z, 3)],
    scale: [roundTo(tile.sx, 3), roundTo(tile.sy, 3), roundTo(depth * 2, 2)],
  // (for Winter Wonderland's ice: which kind of water, and its rectangle)
  }, '__tile', { value: { kind: tile.kind || 'lake', cx: tile.cx, cy: tile.cy, sx: tile.sx, sy: tile.sy, z: tile.z }, enumerable: false }));
}

/**
 * Piers, breakwaters, groynes and quays mapped as areas (closed ways) as world [x, y] rings; and breakwaters and
 * groynes mapped as lines, widened to their width= (else BREAKWATER_WIDTH_M) into a ring along the line.
 */
const BREAKWATER_WIDTH_M = { breakwater: 8, groyne: 3 };

export function pierAreasOf(terrainData, squareSize) {
  const toW = (p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0).slice(0, 2);
  const out = (terrainData.osmFeatures || [])
    .filter((f) => ['pier', 'breakwater', 'groyne', 'quay'].includes(f?.tags?.man_made) && f.type !== 'pier' && f.type !== 'breakwater' && f.geometry?.length > 3
      && Math.abs(f.geometry[0].lat - f.geometry[f.geometry.length - 1].lat) < 1e-9 && Math.abs(f.geometry[0].lng - f.geometry[f.geometry.length - 1].lng) < 1e-9)
    .map((f) => f.geometry.map(toW));
  let lines = 0;
  for (const f of terrainData.osmFeatures || []) {
    if (f?.type !== 'breakwater' || !(f.geometry?.length >= 2)) continue;
    const w = Number.parseFloat(f.tags?.width);
    const half = (Number.isFinite(w) && w > 0.5 && w < 60 ? w : BREAKWATER_WIDTH_M[f.tags?.man_made] || 6) / 2;
    const ring = lineToRing(f.geometry.map(toW), half);
    if (ring) { out.push(ring); lines++; }
  }
  if (lines) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Breakwaters and groynes: ${lines} mapped as line(s), widened into moles (width= or ${BREAKWATER_WIDTH_M.breakwater} m / ${BREAKWATER_WIDTH_M.groyne} m).`);
  return out;
}

// A line [x, y][] widened by half each side into a closed ring (mitred joins, square ends); null if too short.
function lineToRing(pts, half) {
  const p = pts.filter((q, i) => i === 0 || fastHypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) > 0.05);
  if (p.length < 2) return null;
  const left = []; const right = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[Math.max(0, i - 1)]; const b = p[Math.min(p.length - 1, i + 1)];
    const dx = b[0] - a[0]; const dy = b[1] - a[1]; const L = fastHypot(dx, dy) || 1;
    const nx = -dy / L; const ny = dx / L;
    left.push([p[i][0] + nx * half, p[i][1] + ny * half]); right.push([p[i][0] - nx * half, p[i][1] - ny * half]);
  }
  const ring = [...left, ...right.reverse()]; ring.push(ring[0]);
  return ring;
}

/** The mapped coastlines as world [x, y] lines, in the ways' own order (land on the left). */
export function coastLinesOf(terrainData, squareSize) {
  return (terrainData.osmFeatures || [])
    .filter((f) => (f?.type === 'coastline' || f?.tags?.natural === 'coastline') && f.geometry?.length > 1)
    .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0).slice(0, 2)));
}

/**
 * The sea as WaterBlocks (beamngWaterClip.planSeaBlocks), in place of the
 * plane where a tunnel reaches under sea level: none over its trenches, none
 * deeper than its roof over the tube.
 */
export function buildSeaBlockObjects(terrainData, squareSize, biome, seaLevelOffset, dryZones, tunnels, sourceHeightMap = terrainData.heightMap, seaAtUV = null, seaFloor = null, lakeAt = null) {
  const waterProfile = getWaterProfile(biome);
  const minHeight = Number(terrainData?.minHeight);
  const seaZ = (Number.isFinite(minHeight) ? -minHeight : 0) + (Number(seaLevelOffset) || 0);
  const before = { ...terrainData, heightMap: sourceHeightMap };
  const blocks = planSeaBlocks({
    size: terrainData.width * squareSize,
    seaZ,
    // the sea where the ground was below it before grading, and still is
    // (sea floor that was lowered under the sea is sea: its height before is the measuring artifact)
    // (not inside a lake or a river drawn as blocks over the sea's level: its bed, dug under the sea, is the
    // lake's, and the sea's blocks lay under its water as a second surface: the Thames)
    heightAt: (x, y) => (lakeAt?.(x, y) ? seaZ + 1 : seaFloor?.under(x, y)
      ? getTerrainHeightAtWorldXY(x, y, terrainData, squareSize)
      : Math.max(
        getTerrainHeightAtWorldXY(x, y, terrainData, squareSize),
        getTerrainHeightAtWorldXY(x, y, before, squareSize),
      )),
    zones: dryZones,
    minZ: Math.min(0, ...tunnels.flatMap((t) => t.line.map((p) => p.z))),
    // (world x east, y north from the centre -> the map's fractions)
    seaAt: seaAtUV ? (x, y) => { const size = terrainData.width * squareSize; return seaAtUV(x / size + 0.5, 0.5 - y / size); } : null,
  });
  return blocks.map((b, index) => ({
    ...structuredClone(WATER_BLOCK_TEMPLATE),
    cubemap: waterProfile.waterCubemap,
    depthGradientTex: waterProfile.waterDepthGradientTex,
    foamTex: waterProfile.waterFoamTex,
    rippleTex: waterProfile.waterRippleTex,
    gridSize: Math.max(1, Math.floor(Math.min(100, b.sx, b.sy))),
    gridElementSize: roundTo(clamp(Math.min(b.sx, b.sy) / 32, 0.5, 4), 2),
    name: `sea_${index}`,
    persistentId: generatePersistentId(),
    __parent: 'Water',
    position: [roundTo(b.cx, 3), roundTo(b.cy, 3), roundTo(b.z, 3)],
    scale: [roundTo(b.sx, 3), roundTo(b.sy, 3), roundTo(b.depth * 2, 2)],
  }));
}

/**
 * Build one sea-level WaterPlane spanning the exported level.
 */
export function buildSeaLevelWaterPlane(terrainData, biome, seaLevelOffset = 0) {
  const waterProfile = getWaterProfile(biome);
  const minHeight = Number(terrainData?.minHeight);
  const safeSeaLevelOffset = Number.isFinite(Number(seaLevelOffset)) ? Number(seaLevelOffset) : 0;
  // Terrain world-space Z is stored relative to min elevation, so sea level (0m)
  // sits at -minHeight in exported level coordinates.
  const seaLevelZ = (Number.isFinite(minHeight) ? -minHeight : 0) + safeSeaLevelOffset;
  return {
    ...structuredClone(WATER_PLANE_TEMPLATE),
    cubemap: waterProfile.waterCubemap,
    depthGradientTex: waterProfile.waterDepthGradientTex,
    foamTex: waterProfile.waterFoamTex,
    rippleTex: waterProfile.waterRippleTex,
    name: 'ocean',
    persistentId: generatePersistentId(),
    __parent: 'Water',
    position: [0, 0, roundTo(seaLevelZ, 3)],
  };
}

/**
 * Carriageways split into their stretches on and off the given deck parts
 * (a part's road: graph edge -> segment, the carriageway's owner), the
 * stretches on one flagged bridge. A node is on a part within its half width
 * of the part's line.
 */
export function splitOnDecks(carriageways, parts, edges) {
  const byOwner = new Map();
  for (const p of parts) {
    const seg = edges?.[p.edge]?.seg;
    if (seg === undefined) continue;
    if (!byOwner.has(seg)) byOwner.set(seg, []);
    byOwner.get(seg).push(p);
  }
  const onPart = (q, p) => {
    for (let i = 0; i + 1 < p.xy.length; i++) {
      const [ax, ay] = p.xy[i]; const [bx, by] = p.xy[i + 1];
      const vx = bx - ax; const vy = by - ay; const L2 = vx * vx + vy * vy || 1e-9;
      const t = Math.max(0, Math.min(1, ((q[0] - ax) * vx + (q[1] - ay) * vy) / L2));
      if (fastHypot(ax + vx * t - q[0], ay + vy * t - q[1]) <= Math.max(1, p.half * 0.5)) return true;
    }
    return false;
  };
  const out = [];
  for (const cw of carriageways) {
    const own = byOwner.get(cw.owner);
    if (!own || cw.bridge || cw.tunnel) { out.push(cw); continue; }
    const flags = cw.nodes.map((q) => own.some((p) => onPart(q, p)));
    if (!flags.some(Boolean)) { out.push(cw); continue; }
    let start = 0;
    for (let i = 1; i <= cw.nodes.length; i++) {
      if (i < cw.nodes.length && flags[i] === flags[start]) continue;
      // each stretch shares its boundary node with the next (no gap in the road)
      const nodes = cw.nodes.slice(start, Math.min(cw.nodes.length, i + 1));
      if (nodes.length >= 2) out.push({ ...cw, nodes, bridge: flags[start] });
      start = i;
    }
  }
  return out;
}

/**
 * Rivers along year-round waterway centrelines (services/beamngWater.js
 * planRivers): per-node width from the riverbank outline, surface in the
 * channel, kept off the roads; ripples drift downstream at the river's flow.
 */
export function buildRiverObjects(terrainData, squareSize, biome, roads = [], stats = {}, dryZones = [], plan = null) {
  const waterProfile = getWaterProfile(biome);
  const { rivers, stats: riverStats } = plan || planRivers({
    features: terrainData.osmFeatures || [],
    toWorld: (lat, lng) => geoToWorldPoint(lat, lng, terrainData, squareSize, 0),
    heightAt: (x, y) => getTerrainHeightAtWorldXY(x, y, terrainData, squareSize),
    roads,
  });
  Object.assign(stats, riverStats);
  stats.nodesClippedOverTunnels = 0;
  return rivers.map((river, index) => {
    const held = clipRiverNodes(river.nodes, dryZones);
    stats.nodesClippedOverTunnels += held.clipped;
    const nodes = held.nodes.map(([x, y, z, width, depth]) => [roundTo(x, 3), roundTo(y, 3), roundTo(z, 3), roundTo(width, 2), roundTo(depth, 2), 0, 0, 1]);
    const template = structuredClone(RIVER_TEMPLATE);
    template['Ripples (texture animation)'].forEach((layer, i) => { layer.rippleSpeed = roundTo(river.flow / [4, 20, 200][i], 4); });
    return {
      ...template,
      cubemap: waterProfile.riverCubemap,
      depthGradientTex: waterProfile.riverDepthGradientTex,
      rippleTex: waterProfile.riverRippleTex,
      flowMagnitudePhysics: river.flow,
      name: `${river.kind}_${index}`,
      persistentId: generatePersistentId(),
      __parent: 'Water',
      position: nodes[0].slice(0, 3),
      nodes,
    };
  });
}
