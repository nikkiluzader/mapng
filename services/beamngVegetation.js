// Trees, rocks and ground cover: forest placements from mapped woods, tree cover and single trees, kept
// clear of roads and buildings, the forest files and brushes, and the GroundCover objects.
// Moved out of exportBeamNGLevel.js unchanged.
import { frameUV, isTurned } from './mapFrame.js';
import {
  chooseTreeGroupAllowed, chooseTreeItem, fitMappedSize, sanitizeTreeKindsOff, sanitizeTreeModelsOff, treeHintFromTags,
  treeItemHeight, treeSwapMap, understoryGroup,
} from './beamngTrees.js';
import { plantAllowed, WC, WORLDCOVER_ATTRIBUTION } from './worldCover.js';
import { GROUND_CLASSES } from './osmTexture.js';
import { geoToWorldPoint, getTerrainHeightWorld } from './terrainLookup.js';
import { buildUrbanRoadClassifier } from './roadWidth.js';
import {
  getGroundCoverProfile, getManagedForestTemplate, getOwnVegetationSelector, getRockCandidates,
} from './beamngBiomeCatalog.js';
import {
  roundTo, BEAMNG_EXPORT_SERVICE_LOG, generatePersistentId, hashString, inRingXY, isClosedRing, rotationMatrixFromYaw,
  seededRandom, pointInPolygonLatLng,
} from './beamngExportBase.js';
import { exportState } from './beamngExportState.js';
import { toNDJSON } from './beamngLevelFiles.js';

/**
 * Clone managed forest templates by item name and assign fresh persistentIds.
 */
export function cloneManagedItemData(itemNames, biome) {
  const out = {};
  for (const itemName of itemNames) {
    const template = getManagedForestTemplate(biome, itemName);
    if (!template) continue;
    out[itemName] = {
      ...structuredClone(template),
      persistentId: generatePersistentId(),
    };
  }
  return out;
}

/**
 * Build one managed-forest placement record at a geographic point.
 */
function makeForestPlacement(type, point, terrainData, squareSize, seed, scaleMin, scaleMax) {
  const [x, y, z] = geoToWorldPoint(point.lat, point.lng, terrainData, squareSize, 0);
  const yaw = seededRandom(seed + 17) * Math.PI * 2;
  const scale = scaleMin + (scaleMax - scaleMin) * seededRandom(seed + 29);
  return {
    ctxid: 0,
    pos: [roundTo(x, 3), roundTo(y, 3), roundTo(z, 3)],
    rotationMatrix: rotationMatrixFromYaw(yaw),
    scale: roundTo(scale, 6),
    type,
  };
}

// Density multipliers were 2.5 (trees) / 2.0 (grass); together with the
// near-world-sized grass render radius below they made dense vegetation areas
// GPU-bound. 1.5/1.0 keeps coverage convincing at a fraction of the cost.
const BEAMNG_TREE_DENSITY_MULTIPLIER = 1.5;

// The Forest density setting (advanced): how many trees a wood, a canopy patch
// or a park's scatter gets, as a multiplier of the base rates. 'normal' is the
// 1.5 above (about 54 trees a hectare in a wood); real woods stand thicker,
// 'dense' and 'veryDense' come closer at a frame-rate cost. Mapped single
// trees and bushes keep their copies whatever the setting.
export const FOREST_DENSITY = Object.freeze({ light: 1, normal: BEAMNG_TREE_DENSITY_MULTIPLIER, dense: 3, veryDense: 5 });

export const forestDensityMultiplier = (key) => FOREST_DENSITY[key] ?? BEAMNG_TREE_DENSITY_MULTIPLIER;

const BEAMNG_GRASS_DENSITY_MULTIPLIER = 1.0;

// (the forest placement ceilings are in SAFE_CAPS: at 12,000 per type and
// 3,600 per polygon, big forests came out thin)
const BEAMNG_MAX_GROUNDCOVER_ELEMENTS = 650000;

// Grass billboards are camera-relative: GroundCover generates elements out to
// `radius` meters from the viewer. Official levels keep this around 80–160 m;
// grass beyond that is invisible anyway and is pure overdraw.
const BEAMNG_GROUNDCOVER_MAX_RADIUS = 160;

// A GroundCover object spreads `maxElements` across a gridSize×gridSize grid of
// cells, so per-cell density is maxElements / gridSize². BeamNG warns
// ("has too many elements") and culls when a cell exceeds its per-cell billboard
// cap. Shipped levels stay at/under ~10,000 elements per cell (e.g. gridSize 8 /
// maxElements 640,000). Pick the smallest gridSize that keeps per-cell density
// under this budget so dense fields don't overflow their cells.
const BEAMNG_MAX_GROUNDCOVER_PER_CELL = 10000;

function gridSizeForElements(maxElements, minGridSize = 2) {
  const needed = Math.ceil(Math.sqrt(Math.max(1, maxElements) / BEAMNG_MAX_GROUNDCOVER_PER_CELL));
  return Math.max(minGridSize, needed);
}

// GroundCover renders billboards in a gridSize×gridSize grid of cells spanning the
// camera-relative `radius`. A cell re-populates as a single unit when the camera
// crosses into it, so oversized cells visibly "pop" in as blocks on a grid as you
// approach. Sizing gridSize purely from the per-cell element cap minimises gridSize
// and yields coarse cells (e.g. radius 160 / gridSize 6 ⇒ ~53 m cells). Official
// lush-grass covers instead keep cells ~25 m (Utah Grass_green: radius 100 /
// gridSize 8). Drive gridSize off the radius so cells stay ~25 m, while never
// dropping below the element-cap minimum (smaller cells only ever hold fewer
// elements, so the cap is never violated). Capped at 16 to bound per-object cost.
const BEAMNG_GROUNDCOVER_TARGET_CELL_M = 25;

function gridSizeForCover(radius, maxElements) {
  const cellDriven = Math.ceil((2 * radius) / BEAMNG_GROUNDCOVER_TARGET_CELL_M);
  return Math.min(16, Math.max(gridSizeForElements(maxElements), cellDriven));
}

/**
 * Randomly jitter a lat/lng point by up to N meters using deterministic seed.
 */
function jitterLatLngByMeters(point, meters, seed) {
  if (!meters || meters <= 0) return point;
  const metersPerDegLat = 111320;
  const cosLat = Math.max(0.2, Math.cos((point.lat * Math.PI) / 180));
  const metersPerDegLng = 111320 * cosLat;
  const angle = seededRandom(seed + 0.17) * Math.PI * 2;
  const radius = seededRandom(seed + 0.31) * meters;
  const dLat = (Math.sin(angle) * radius) / metersPerDegLat;
  const dLng = (Math.cos(angle) * radius) / metersPerDegLng;
  return {
    lat: point.lat + dLat,
    lng: point.lng + dLng,
  };
}

/**
 * Sample pseudo-random placements inside a polygon feature with hole support.
 */
function sampleAreaPlacements(feature, terrainData, squareSize, itemType, densityPerSqM, maxCount, scaleMin, scaleMax, baseSeed) {
  if (!Array.isArray(feature.geometry) || feature.geometry.length < 3) return [];
  const ring = isClosedRing(feature.geometry) ? feature.geometry.slice(0, -1) : feature.geometry;
  if (ring.length < 3) return [];
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const pt of ring) {
    minLat = Math.min(minLat, pt.lat);
    maxLat = Math.max(maxLat, pt.lat);
    minLng = Math.min(minLng, pt.lng);
    maxLng = Math.max(maxLng, pt.lng);
  }
  const centerLat = (minLat + maxLat) * 0.5;
  const metersPerDegLng = 111320 * Math.cos((centerLat * Math.PI) / 180);
  const widthM = Math.max(1, (maxLng - minLng) * metersPerDegLng);
  const heightM = Math.max(1, (maxLat - minLat) * 111320);
  const count = Math.min(maxCount, Math.max(0, Math.floor(widthM * heightM * densityPerSqM)));
  const placements = [];
  for (let i = 0; i < count; i++) {
    const seed = baseSeed + i * 13.37;
    const lat = minLat + (maxLat - minLat) * seededRandom(seed + 1);
    const lng = minLng + (maxLng - minLng) * seededRandom(seed + 2);
    const pt = { lat, lng };
    if (!pointInPolygonLatLng(pt, ring)) continue;
    let inHole = false;
    for (const hole of feature.holes || []) {
      if (pointInPolygonLatLng(pt, hole)) {
        inHole = true;
        break;
      }
    }
    if (inHole) continue;
    placements.push(makeForestPlacement(itemType, pt, terrainData, squareSize, seed, scaleMin, scaleMax));
  }
  return placements;
}

// How far trunks (and bushes, rocks) stay from a road's or sidewalk's edge.
export const VEGETATION_CLEAR_TREE_M = 2;

export const VEGETATION_CLEAR_LOW_M = 0.75;

// A model's own low reach (how far its roots, trunk and low boughs stand out below 4.5 m, beamngTreeLibrary.js) keeps
// clear of the edge too, with this much to spare: a jungle tree's roots reach 12 m, a 2 m margin left them and its
// fallen boughs across the lane (reported 2026-12-12).
export const VEGETATION_CLEAR_REACH_PAD_M = 0.5;

// A mapped tree stands exactly where it is mapped, on a road's asphalt too (never moved or left out for a road:
// the user's decision, 2026-12-12), its crown over the kerb as a street tree's is. Its trunk, roots and
// boughs below 2 m (the model's trunk reach, beamngTreeLibrary.js) may reach this far over a road's driving surface;
// past that it is drawn as another model of its kind that keeps within it (a jungle filler's roots reach 12 m).
export const MAPPED_TREE_OVER_EDGE_M = 0.5;

const CLEARANCE_CELL_M = 16;

/**
 * Clearance test against strips [{ points: [[x, y, ...]...], half }]:
 * returns clearOf(x, y, margin), true within half + margin of any strip.
 */
export const SEAM_ROAD_MARGIN_M = 0.5;   // terrain seams: a road and this much round it are never smoothed

export function buildClearanceIndex(strips) {
  const segments = [];
  const grid = new Map();
  let maxHalf = 0;
  // (halfAt: a road's half at each point where it tapers or its lanes change along the way, as its surface is drawn;
  // judged by its one widest half, a tree mapped in its bed beside the narrow stretch counted as standing on the
  // asphalt and was moved: thecoachtoma, Kaunas Savanorių pr., 2026-12-12)
  for (const { points, half, halfAt } of strips) {
    maxHalf = Math.max(maxHalf, half, ...(halfAt || []));
    for (let i = 0; i + 1 < points.length; i++) {
      const [ax, ay] = points[i];
      const [bx, by] = points[i + 1];
      const ha = halfAt?.[i] ?? half; const hb = halfAt?.[i + 1] ?? half;
      const idx = segments.push({ ax, ay, bx, by, half: ha, dh: hb - ha }) - 1;
      for (let gx = Math.floor(Math.min(ax, bx) / CLEARANCE_CELL_M); gx <= Math.floor(Math.max(ax, bx) / CLEARANCE_CELL_M); gx++) {
        for (let gy = Math.floor(Math.min(ay, by) / CLEARANCE_CELL_M); gy <= Math.floor(Math.max(ay, by) / CLEARANCE_CELL_M); gy++) {
          const key = `${gx},${gy}`;
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(idx);
        }
      }
    }
  }
  const within = (x, y, margin) => {
    const r = Math.ceil((maxHalf + margin) / CLEARANCE_CELL_M);
    const cx = Math.floor(x / CLEARANCE_CELL_M);
    const cy = Math.floor(y / CLEARANCE_CELL_M);
    for (let gx = cx - r; gx <= cx + r; gx++) {
      for (let gy = cy - r; gy <= cy + r; gy++) {
        for (const idx of grid.get(`${gx},${gy}`) || []) {
          const s = segments[idx];
          const dx = s.bx - s.ax;
          const dy = s.by - s.ay;
          const len = dx * dx + dy * dy;
          const t = len > 0 ? Math.max(0, Math.min(1, ((x - s.ax) * dx + (y - s.ay) * dy) / len)) : 0;
          const reach = s.half + t * s.dh + margin;
          if ((s.ax + t * dx - x) ** 2 + (s.ay + t * dy - y) ** 2 < reach * reach) return true;
        }
      }
    }
    return false;
  };
  // (the strip a point lies on or within margin of, the nearest by its distance past the edge: { px, py: the nearest
  // point of its centre line, half, d: the distance to that point }, or null)
  within.nearest = (x, y, margin = 0) => {
    const r = Math.ceil((maxHalf + margin) / CLEARANCE_CELL_M);
    const cx = Math.floor(x / CLEARANCE_CELL_M);
    const cy = Math.floor(y / CLEARANCE_CELL_M);
    let best = null;
    for (let gx = cx - r; gx <= cx + r; gx++) {
      for (let gy = cy - r; gy <= cy + r; gy++) {
        for (const idx of grid.get(`${gx},${gy}`) || []) {
          const s = segments[idx];
          const dx = s.bx - s.ax;
          const dy = s.by - s.ay;
          const len = dx * dx + dy * dy;
          const t = len > 0 ? Math.max(0, Math.min(1, ((x - s.ax) * dx + (y - s.ay) * dy) / len)) : 0;
          const px = s.ax + t * dx; const py = s.ay + t * dy;
          const d = Math.hypot(px - x, py - y);
          const half = s.half + t * s.dh;
          if (d < half + margin && (!best || d - half < best.d - best.half)) best = { px, py, half, d, nx: len > 0 ? -dy / Math.sqrt(len) : 1, ny: len > 0 ? dx / Math.sqrt(len) : 0 };
        }
      }
    }
    return best;
  };
  return within;
}

// Scattered trees per m² over open, tended or lived-in land (BeamNG's own
// towns stand in trees; ours only had the ones OSM maps one by one).
const SCATTER_TREES = {
  park: 0.0005, garden: 0.0005, cemetery: 0.0005, recreation_ground: 0.0004, village_green: 0.0004,
  golf_course: 0.0003, residential: 0.0006, wetland: 0.001,
};

function scatterDensityOf(tags, wetland) {
  if (wetland === '') return SCATTER_TREES.wetland;   // an untagged wetland: trees among its bushes
  if (tags.leisure === 'park' || tags.leisure === 'garden') return SCATTER_TREES.park;
  if (tags.leisure === 'golf_course') return SCATTER_TREES.golf_course;
  if (tags.landuse === 'cemetery' || tags.amenity === 'grave_yard') return SCATTER_TREES.cemetery;
  if (tags.landuse === 'recreation_ground' || tags.leisure === 'recreation_ground') return SCATTER_TREES.recreation_ground;
  if (tags.landuse === 'village_green') return SCATTER_TREES.village_green;
  if (tags.landuse === 'residential') return SCATTER_TREES.residential;
  return 0;
}

// Canopy trees from the satellite ground classes (terrainData.groundClasses,
// osmTexture.js satelliteGroundClasses): the trees of the yards, streets
// and woods OSM never mapped. Each connected patch of tree-crown cells is a
// tree (a yard's lone crown: one, at its middle) or, past CANOPY_SINGLE_M2,
// a stand sampled at the density of an OSM wood.
const CANOPY_CLASS = GROUND_CLASSES.indexOf('trees');

const CANOPY_MIN_M2 = 12;          // smaller: noise the majority filter left

const CANOPY_SINGLE_M2 = 160;      // up to here, one crown (or two touching)

const CANOPY_TREES_PER_M2 = 0.0036;

const CANOPY_MAPPED_TREE_M = 5;

// Plants under the trees of a wood or a large canopy stand (ferns; broad
// leaves in the tropics; none on dry floors): per m², and the least stand.
const UNDERSTORY_PER_M2 = 0.012;

const UNDERSTORY_MIN_STAND_M2 = 1500;    // a mapped tree this close is that crown

// Cells of a north-up w×h grid over bounds inside any of the rings (holes cut out).
function rasterizeAreas(areas, w, h, bounds) {
  const mask = new Uint8Array(w * h);
  const { north, south, east, west } = bounds;
  const gx = (lng) => ((lng - west) / (east - west)) * w;
  const gy = (lat) => ((north - lat) / (north - south)) * h;
  // (a turned map's grid runs along its own axes: services/mapFrame.js frameUV)
  const turned = isTurned(bounds);
  const cellOf = (p) => { if (!turned) return [gx(p.lng), gy(p.lat)]; const q = frameUV(bounds, p.lat, p.lng); return [q.u * w, q.v * h]; };
  for (const { ring, holes } of areas) {
    const rings = [ring, ...(holes || [])].map((r) => r.map(cellOf));
    let y0 = Infinity; let y1 = -Infinity;
    for (const [, y] of rings[0]) { if (y < y0) y0 = y; if (y > y1) y1 = y; }
    for (let row = Math.max(0, Math.floor(y0)); row <= Math.min(h - 1, Math.ceil(y1)); row++) {
      const cy = row + 0.5;
      const xs = [];
      for (const r of rings) {
        for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
          const [xi, yi] = r[i]; const [xj, yj] = r[j];
          if ((yi > cy) !== (yj > cy)) xs.push(xi + ((cy - yi) / (yj - yi)) * (xj - xi));
        }
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let col = Math.max(0, Math.ceil(xs[k] - 0.5)); col <= Math.min(w - 1, Math.floor(xs[k + 1] - 0.5)); col++) mask[row * w + col] = 1;
      }
    }
  }
  return mask;
}

/**
 * Canopy patches outside `covered`: [{ cells: [index…], cx, cy }] in grid
 * cells (4-connected), smallest dropped.
 */
function canopyPatches(cls, w, h, covered, minCells) {
  const seen = new Uint8Array(w * h);
  const patches = [];
  const stack = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || cls[start] !== CANOPY_CLASS || covered[start]) continue;
    const cells = [];
    seen[start] = 1;
    stack.push(start);
    let sx = 0; let sy = 0;
    while (stack.length) {
      const i = stack.pop();
      cells.push(i);
      const x = i % w; const y = (i - x) / w;
      sx += x; sy += y;
      if (x > 0) visit(i - 1);
      if (x < w - 1) visit(i + 1);
      if (y > 0) visit(i - w);
      if (y < h - 1) visit(i + w);
    }
    if (cells.length >= minCells) patches.push({ cells, cx: sx / cells.length + 0.5, cy: sy / cells.length + 0.5 });
  }
  return patches;
  function visit(j) {
    if (!seen[j] && cls[j] === CANOPY_CLASS && !covered[j]) { seen[j] = 1; stack.push(j); }
  }
}

// (the paint rounds to 1 m cells and blends a cell further; a big trunk is ~1 m)
const OPEN_GROUND_CLEAR_M = 4;

const TREELESS_GOLF = new Set(['bunker', 'green', 'tee', 'fairway', 'driving_range', 'water_hazard', 'lateral_water_hazard']);

// a plant under water: kept one in this many, only near a road
export const UNDERWATER_KEEP = 30;

export const UNDERWATER_ROAD_M = 25;

// Trees OSM maps one by one (natural=tree points): always built where they are mapped, on a sidewalk, by a kerb, under
// a deck or on a court ("if they are marked in osm just build them collisions be damned": thecoachtoma, 2026-12-02;
// the user agreed). Their placements are marked here; the clearance pass (beamngStageObjects.js) and the caps leave
// them. Only a chunk's edge and a shaped level's footprint (no ground there) still take them out.
export const MAPPED_TREE_PLACEMENTS = new WeakSet();

export async function buildForestPlacements(terrainData, squareSize, { includeTrees, includeRocks, treeMix = null, water = null, forestDensity = 'normal', treeKindsOff = [], treeSwaps = [], treeModelsOff = [], winter = false }, biome, tick = async () => {}) {
  let winterFirs = 0; let winterBushes = 0;
  // (Fine-tuning's tree choices: kinds left out are drawn again as the others, a kind swapped is the other, single models left out)
  const kindsOff = new Set(sanitizeTreeKindsOff(treeKindsOff));
  const kindSwaps = treeSwapMap(treeSwaps);
  const modelsOff = new Set(sanitizeTreeModelsOff(treeModelsOff));
  const winterModelsOff = new Set([...modelsOff, 'mapng_tree_scots_pine', 'scots_pine']);
  // (what the land cover left out, for the report: set when trees are planted)
  let landCover = null;
  // Buildings, water and open playing ground, for the scattered and canopy
  // trees (a yard's tree is not in the house or the pool): world rings
  // bucketed by 32 m cells
  const AVOID_CELL = 32;
  const avoid = new Map();
  for (const f of terrainData.osmFeatures || []) {
    const isBuilding = f?.type === 'building';
    const isWater = f?.type === 'water' || f?.tags?.natural === 'water';
    // open ground no tree stands on: bunkers, greens, tees, fairways, pitches,
    // running tracks, car parks (a crown overhanging one put its trunk in
    // the sand, or in a car park's aisle)
    // (a pool by its deck too: services/pools.js, up to 4 m round it)
    const isOpen = TREELESS_GOLF.has(f?.tags?.golf) || f?.tags?.leisure === 'pitch' || f?.tags?.leisure === 'track' || f?.tags?.leisure === 'swimming_pool'
      || (f?.tags?.amenity === 'parking' && !['multi-storey', 'underground', 'rooftop'].includes(f.tags.parking));
    if ((!isBuilding && !isWater && !isOpen) || !(f.geometry?.length >= 3)) continue;
    const ring = f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0));
    const pad = isBuilding ? 2 : isOpen ? OPEN_GROUND_CLEAR_M : 1;
    const box = [Math.min(...ring.map((p) => p[0])) - pad, Math.min(...ring.map((p) => p[1])) - pad, Math.max(...ring.map((p) => p[0])) + pad, Math.max(...ring.map((p) => p[1])) + pad];
    if ((box[2] - box[0]) * (box[3] - box[1]) > 4e6) continue;   // a whole sea or lake: its own trees are not placed anyway
    const item = { ring, box, isBuilding, isOpen };
    for (let cx = Math.floor(box[0] / AVOID_CELL); cx <= Math.floor(box[2] / AVOID_CELL); cx++) {
      for (let cy = Math.floor(box[1] / AVOID_CELL); cy <= Math.floor(box[3] / AVOID_CELL); cy++) {
        const k = `${cx},${cy}`;
        if (!avoid.has(k)) avoid.set(k, []);
        avoid.get(k).push(item);
      }
    }
  }
  for (const ring of terrainData.parkingBayRings || []) {
    const box = [Math.min(...ring.map((p) => p[0])) - 1, Math.min(...ring.map((p) => p[1])) - 1, Math.max(...ring.map((p) => p[0])) + 1, Math.max(...ring.map((p) => p[1])) + 1];
    const item = { ring, box, isBuilding: false, isOpen: false };
    for (let cx = Math.floor(box[0] / AVOID_CELL); cx <= Math.floor(box[2] / AVOID_CELL); cx++) {
      for (let cy = Math.floor(box[1] / AVOID_CELL); cy <= Math.floor(box[3] / AVOID_CELL); cy++) {
        const key = `${cx},${cy}`;
        if (!avoid.has(key)) avoid.set(key, []);
        avoid.get(key).push(item);
      }
    }
  }
  const inRingXY = (x, y, ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]; const [xj, yj] = ring[j];
      if (((yi > y) !== (yj > y)) && x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-12) + xi) inside = !inside;
    }
    return inside;
  };
  const nearRingXY = (x, y, ring, d) => {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[j]; const [bx, by] = ring[i];
      const dx = bx - ax; const dy = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / ((dx * dx + dy * dy) || 1e-12)));
      if ((ax + t * dx - x) ** 2 + (ay + t * dy - y) ** 2 < d * d) return true;
    }
    return false;
  };
  // (a building by its box grown 2 m: trunks and crowns clear of the walls;
  // a bunker or green also by a strip round its edge, where its paint runs)
  const inBuildingOrWater = (x, y) => (avoid.get(`${Math.floor(x / AVOID_CELL)},${Math.floor(y / AVOID_CELL)}`) || [])
    .some((it) => x >= it.box[0] && x <= it.box[2] && y >= it.box[1] && y <= it.box[3]
      && (it.isBuilding || inRingXY(x, y, it.ring) || (it.isOpen && nearRingXY(x, y, it.ring, OPEN_GROUND_CLEAR_M))));

  const inOpenOrWater = (x, y) => (avoid.get(`${Math.floor(x / AVOID_CELL)},${Math.floor(y / AVOID_CELL)}`) || [])
    .some((it) => !it.isBuilding && x >= it.box[0] && x <= it.box[2] && y >= it.box[1] && y <= it.box[3] && inRingXY(x, y, it.ring));

  const regularPlacementsByType = new Map();
  const priorityPlacementsByType = new Map();
  // (woods, canopy patches, scrub and the parks' scatter by the setting; a
  // mapped tree's or bush's copies by the base rate)
  const treeDensityMultiplier = forestDensityMultiplier(forestDensity);
  // (undergrowth thickens up to 'dense' only; a park's or yard's scatter
  // never past 'normal': more there is a wood, not a park)
  const bushDensityMultiplier = Math.min(treeDensityMultiplier, FOREST_DENSITY.dense);
  const scatterDensityMultiplier = Math.min(treeDensityMultiplier, FOREST_DENSITY.normal);
  const pointCopyMultiplier = BEAMNG_TREE_DENSITY_MULTIPLIER;
  /**
   * Add a forest placement to priority or regular buckets with hard caps.
   */
  let placed = 0;
  // (a point off the map comes back from geoToWorldPoint pinned to its edge:
  // trees of a way or a scatter reaching past the bounds piled up there, 1277
  // in one corner of a dense 2 km export, and BeamNG's forest cell tree
  // recursed on the pile until it overflowed the stack and crashed the load)
  const forestHalf = (terrainData.width * squareSize) / 2;
  // Under water (the sea plane, a lake's blocks): water is a surface a driver
  // sees from the road, so what stands below it is left out, but for one in
  // UNDERWATER_KEEP within UNDERWATER_ROAD_M of a drawn road (St. Augustine's
  // tidal marsh, lidar under the sea plane: 119,531 ferns and bushes under
  // the water). A tree OSM maps by itself always stands.
  const underwater = { dropped: 0, kept: 0 };
  const mappedTrees = { placed: 0, noModel: 0, onOpenGround: 0, sized: 0, sizeClamped: 0 };
  const pushPlacement = (placement, { priority = false, mapped = false } = {}) => {
    if (!getManagedForestTemplate(biome, placement.type)) { if (mapped) mappedTrees.noModel++; return; }
    if (mapped) {
      // (past every cap, first in its model's list: never cut for a scattered tree)
      if (!(Math.abs(placement.pos[0]) < forestHalf && Math.abs(placement.pos[1]) < forestHalf)) return;
      if (!priorityPlacementsByType.has(placement.type)) priorityPlacementsByType.set(placement.type, []);
      priorityPlacementsByType.get(placement.type).push(placement);
      MAPPED_TREE_PLACEMENTS.add(placement); mappedTrees.placed++; placed++;
      return;
    }
    if (!mapped && water?.underWater?.(placement.pos[0], placement.pos[1], placement.pos[2])) {
      const nearRoad = water.nearRoad?.(placement.pos[0], placement.pos[1]);
      if (!nearRoad || seededRandom(hashString(`uw:${Math.round(placement.pos[0] * 10)}:${Math.round(placement.pos[1] * 10)}`)) >= 1 / UNDERWATER_KEEP) { underwater.dropped++; return; }
      underwater.kept++;
    }
    if (!(Math.abs(placement.pos[0]) < forestHalf && Math.abs(placement.pos[1]) < forestHalf)) return;
    if (placed >= exportState.caps.forestTotal) return;
    const target = priority ? priorityPlacementsByType : regularPlacementsByType;
    if (!target.has(placement.type)) target.set(placement.type, []);
    const list = target.get(placement.type);
    if (list.length >= exportState.caps.forestPerType) return;
    list.push(placement);
    placed++;
  };

  if (includeTrees) {
    // Regional trees (services/beamngTrees.js): every tree picks its group from
    // its tags, the climate at its position and whether it stands in town, then
    // a model of that group (nearest its OSM height when mapped).
    const isUrbanPlace = buildUrbanRoadClassifier(terrainData.osmFeatures || []);
    // The biome's own signature models join the candidates (not borrowed ones).
    const SIGNATURE_SELECTORS = {
      deciduous: 'default', oak_west: 'default', tropical: 'default', conifer: 'needle', pine_west: 'needle',
      palm: 'palm', shrub: 'bush', desert_shrub: 'bush',
    };
    const signature = (group) => {
      const type = getOwnVegetationSelector(biome, SIGNATURE_SELECTORS[group]);
      if (!type) return [];
      const height = treeItemHeight(type);
      return [height != null ? { type, height } : { type, height: group.includes('shrub') ? 2.5 : 10, guess: true }];
    };
    // What really covers the ground (services/worldCover.js, ESA WorldCover,
    // 10 m): trees from a mapped wood only where there is tree cover, bushes
    // not on rock or snow, no scattered trees on bare ground. OSM's woods are
    // often drawn generously, and in the mountains far above the tree line
    // (Tignes: 144,000 trees above 2,250 m, most of them in the open).
    const worldSize = terrainData.width * squareSize;
    // (read while generating: terrainData.landCover; the export downloads
    // nothing, so a terrain without it plants by OSM alone)
    let coverN = Math.min(4096, Math.max(64, Math.ceil(worldSize / 10)));
    let coverGrid = null;
    if (terrainData.landCover?.grid) ({ grid: coverGrid, n: coverN } = terrainData.landCover);
    else console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} No land cover (WorldCover) with this terrain; trees follow OSM alone.`);
    const coverAt = (x, y) => {
      if (!coverGrid) return 0;
      const c = Math.min(coverN - 1, Math.max(0, Math.floor((x / worldSize + 0.5) * coverN)));
      const r = Math.min(coverN - 1, Math.max(0, Math.floor((0.5 - y / worldSize) * coverN)));
      return coverGrid[r * coverN + c];
    };
    const coverDropped = { wood: 0, bush: 0, scatter: 0 };
    const coverKeeps = (placement, kind, seedText) => {
      if (plantAllowed(coverAt(placement.pos[0], placement.pos[1]), kind, seededRandom(hashString(seedText)))) return true;
      coverDropped[kind]++;
      return false;
    };
    // (a placement's height above the sea, for the species: conifers in the mountains)
    const baseZ = Number.isFinite(terrainData.minHeight) ? terrainData.minHeight : 0;
    const elevationOf = (placement) => placement.pos[2] + baseZ;
    landCover = { used: !!coverGrid, dropped: coverDropped, attribution: WORLDCOVER_ATTRIBUTION };
    // (the biome's own olive or cypress: its mapped size when it has one, else a small jitter)
    const ownSpecies = (type, tags, seed) => (treeItemHeight(type) != null && fitMappedSize([{ type, height: treeItemHeight(type) }], tags))
      || { type, scale: 0.85 + 0.3 * seededRandom(hashString(`${seed}:s`)) };
    const pickTree = ({ kind, tags, point, urban, area, seed, elevation = null }) => {
      // (Winter Wonderland, winterWonderland.js: every tree a fir, whatever is mapped or grows here; where it stands
      // and its mapped size are kept)
      // (the firs of the conifer group: its Scots pine has a bare trunk and a flat crown, no Christmas tree. Bushes:
      // the two fir bushes, so nothing stands green-leaved in the snow.)
      if (winter && kind === 'tree') { winterFirs++; return chooseTreeItem('conifer', { tags, lat: point.lat, lon: point.lng, seed, extra: signature('conifer'), modelsOff: winterModelsOff }); }
      if (winter && kind === 'shrub') { winterBushes++; return { type: seededRandom(hashString(`${seed}:wb`)) < 0.5 ? 'mapng_tree_tree_douglasfir_bush_a' : 'mapng_tree_tree_douglasfir_bush_b', scale: 0.85 + 0.3 * seededRandom(hashString(`${seed}:s`)) }; }
      const hint = treeHintFromTags(tags);
      // exact species the biome ships (Italy: olive, cypress)
      if (kind === 'tree' && (hint === 'olive' || hint === 'cypress')) {
        const type = getOwnVegetationSelector(biome, hint);
        if (type) return ownSpecies(type, tags, seed);
      }
      // (trees mapped with a size and no species: the kind drawn from that size, so a row tagged alike is one kind of tree
      // at one size; drawn from each tree's own seed, three street trees tagged 10 m came out an oak, a big oak and an
      // aspen, coverage level 2026-12-03)
      const sized = !hint && (tags.height != null || tags.diameter_crown != null);
      const groupSeed = sized ? `mapped-size:${tags.height ?? ''}:${tags.diameter_crown ?? ''}` : seed;
      const group = chooseTreeGroupAllowed({ kind, tags, lat: point.lat, lon: point.lng, urban, area, seed: groupSeed, mix: treeMix, elevation }, kindsOff, kindSwaps);
      // (an olive or cypress drawn from the local mix: the biome's own, if it ships one)
      if (kind === 'tree' && (group === 'olive' || group === 'cypress')) {
        const type = getOwnVegetationSelector(biome, group);
        if (type) return { type, scale: 0.85 + 0.3 * seededRandom(hashString(`${seed}:s`)) };
      }
      return chooseTreeItem(group, { tags, lat: point.lat, lon: point.lng, seed, extra: signature(group), modelsOff });
    };
    const satelliteGround = terrainData.groundClasses?.cls?.length === terrainData.groundClasses?.w * terrainData.groundClasses?.h
      ? terrainData.groundClasses : null;
    // (no satellite classes: the land cover's own tree cells stand for the canopy. Without imagery, unmapped tree
    // cover was left bare though the step said it planted where the land cover has trees: coverage level, 2026-11-24)
    const ground = satelliteGround || (coverGrid ? (() => {
      const cls = new Uint8Array(coverN * coverN).fill(255);
      for (let i = 0; i < cls.length; i++) if (coverGrid[i] === WC.TREES || coverGrid[i] === WC.MANGROVES) cls[i] = CANOPY_CLASS;
      return { cls, w: coverN, h: coverN, fromLandCover: true };
    })() : null);
    const centroidOf = (feature) => {
      const g = feature.geometry || [];
      const n = Math.max(1, g.length);
      return { lat: g.reduce((a, p) => a + p.lat, 0) / n, lng: g.reduce((a, p) => a + p.lng, 0) / n };
    };

    for (const feature of terrainData.osmFeatures || []) {
      await tick();
      if (feature.type === 'vegetation' && feature.geometry?.length === 1) {
        const seed = hashString(`${feature.id}:${feature.geometry[0].lat}:${feature.geometry[0].lng}`);
        const point = feature.geometry[0];
        const tags = feature.tags || {};
        const isBush = tags.natural === 'shrub';
        const isTreeRow =
          tags.natural === 'tree_row' ||
          tags.tree_row === 'yes' ||
          tags.source_feature === 'tree_row';
        const urban = isUrbanPlace({ id: `veg:${feature.id}`, geometry: [point] });
        const pointCopies = isTreeRow
          ? 1
          : isBush
            ? Math.max(1, Math.round(pointCopyMultiplier))
            : Math.max(1, Math.round(pointCopyMultiplier));
        const jitterMeters = isBush ? 2.2 : 5.5;
        for (let i = 0; i < pointCopies; i++) {
          const cloneSeed = seed + i * 97.13;
          const sampledPoint = i === 0 ? point : jitterLatLngByMeters(point, jitterMeters, cloneSeed);
          const choice = pickTree({
            kind: isBush ? 'shrub' : 'tree',
            // copies are neighbours, not the same tree: only the original keeps the mapped height
            tags: i === 0 ? tags : { ...tags, height: undefined, est_height: undefined, diameter_crown: undefined },
            point: sampledPoint, urban, area: false, seed: `${feature.id}:${i}`,
          });
          if (!choice) continue;
          const placement = makeForestPlacement(choice.type, sampledPoint, terrainData, squareSize, cloneSeed, 1, 1);
          // not in a pool, on a court or a field (a copy scattered round a
          // mapped tree landed on a basketball slab); the copies not in a
          // building either (the mapped tree itself may stand by a wall)
          // (the mapped tree itself always stands: MAPPED_TREE_PLACEMENTS)
          if (i > 0 && inBuildingOrWater(placement.pos[0], placement.pos[1])) continue;
          if (i === 0 && inOpenOrWater(placement.pos[0], placement.pos[1])) mappedTrees.onOpenGround++;
          placement.scale = roundTo(choice.scale, 6);
          // (sized as mapped: height=* / diameter_crown=*; clamped where no model of its kind comes near)
          if (i === 0 && choice.mappedSize) { mappedTrees.sized++; if (choice.scale === 0.5 || choice.scale === 1.6) mappedTrees.sizeClamped++; }
          pushPlacement(placement, { priority: isTreeRow, mapped: i === 0 });
        }
      }
      if (feature.type === 'landuse') {
        const tags = feature.tags || {};
        const wetland = tags.natural === 'wetland' ? String(tags.wetland || '').toLowerCase() : null;
        const isTreeArea =
          tags.natural === 'wood' ||
          tags.natural === 'forest' ||
          tags.landuse === 'forest' ||
          tags.landuse === 'orchard' ||
          tags.landcover === 'trees' ||
          wetland === 'swamp' || wetland === 'mangrove';
        const isBushArea =
          tags.natural === 'scrub' ||
          tags.natural === 'heath' ||
          tags.natural === 'shrubbery' ||
          tags.landcover === 'scrub' ||
          (wetland !== null && wetland !== 'swamp' && wetland !== 'mangrove' && wetland !== 'tidalflat');
        // trees scattered over parks, cemeteries, greens, golf courses and
        // the yards of a residential area (none had any but mapped ones)
        // (with the satellite's canopy, the real trees stand there instead; the land cover's 10 m tree cells miss a
        // park's single trees, so they are still scattered without a satellite)
        const scatter = satelliteGround ? 0 : scatterDensityOf(tags, wetland);
        if (scatter > 0) {
          const centre = centroidOf(feature);
          const urban = isUrbanPlace({ id: `area:${feature.id}`, geometry: [centre] });
          const placements = sampleAreaPlacements(feature, terrainData, squareSize, 'area_tree', scatter * scatterDensityMultiplier,
            exportState.caps.forestPerArea, 1, 1, hashString(`${feature.id}:scatter`));
          placements.forEach((placement, idx) => {
            if (inBuildingOrWater(placement.pos[0], placement.pos[1])) return;
            if (!coverKeeps(placement, 'scatter', `${feature.id}:wcs${idx}`)) return;
            const choice = pickTree({ kind: 'tree', tags, point: centre, urban, area: true, seed: `${feature.id}:s${idx}`, elevation: elevationOf(placement) });
            if (!choice) return;
            placement.type = choice.type;
            placement.scale = roundTo(choice.scale, 6);
            pushPlacement(placement);
          });
        }
        if (!isTreeArea && !isBushArea) continue;
        const centre = centroidOf(feature);
        const urban = isUrbanPlace({ id: `area:${feature.id}`, geometry: [centre] });
        if (isTreeArea) {
          // Use polygon-driven sampling for BeamNG export so tree coverage
          // reflects full OSM vegetation areas, independent of 3D preview caps.
          const isOrchard = tags.landuse === 'orchard';
          const placements = sampleAreaPlacements(
            feature,
            terrainData,
            squareSize,
            'area_tree',
            (isOrchard ? 0.0028 : 0.0036) * treeDensityMultiplier,
            exportState.caps.forestPerArea,
            1,
            1,
            hashString(`${feature.id}:tree_area`),
          );
          placements.forEach((placement, idx) => {
            if (!coverKeeps(placement, 'wood', `${feature.id}:wca${idx}`)) return;
            const choice = pickTree({ kind: 'tree', tags, point: centre, urban, area: true, seed: `${feature.id}:a${idx}`, elevation: elevationOf(placement) });
            if (!choice) return;
            placement.type = choice.type;
            placement.scale = roundTo(choice.scale, 6);
            pushPlacement(placement);
          });
          // the wood's floor: ferns, or broad leaves in the tropics (not
          // under an orchard's mown rows)
          const floor = isOrchard ? null : understoryGroup(centre.lat, centre.lng);
          if (floor) {
            sampleAreaPlacements(feature, terrainData, squareSize, 'area_bush', UNDERSTORY_PER_M2 * bushDensityMultiplier,
              exportState.caps.forestPerArea, 1, 1, hashString(`${feature.id}:floor`)).forEach((placement, idx) => {
              // (a wood's floor only under its trees: the same land cover rule)
              if (!plantAllowed(coverAt(placement.pos[0], placement.pos[1]), 'wood', seededRandom(hashString(`${feature.id}:wcf${idx}`)))) return;
              const choice = chooseTreeItem(floor, { lat: centre.lat, lon: centre.lng, seed: `${feature.id}:f${idx}` });
              if (!choice) return;
              placement.type = choice.type;
              placement.scale = roundTo(choice.scale, 6);
              pushPlacement(placement);
            });
          }
        }
        if (isBushArea) {
          const placements = sampleAreaPlacements(
            feature,
            terrainData,
            squareSize,
            'area_bush',
            0.004 * bushDensityMultiplier,
            exportState.caps.forestPerArea,
            1,
            1,
            hashString(feature.id),
          );
          placements.forEach((placement, idx) => {
            if (!coverKeeps(placement, 'bush', `${feature.id}:wcb${idx}`)) return;
            const choice = pickTree({ kind: 'shrub', tags, point: centre, urban, area: true, seed: `${feature.id}:b${idx}` });
            if (!choice) return;
            placement.type = choice.type;
            placement.scale = roundTo(choice.scale * (0.75 + 0.45 * seededRandom(hashString(`${feature.id}:bs${idx}`))), 6);
            pushPlacement(placement);
          });
        }
      }
    }
    if (ground) await placeCanopyTrees();

    async function placeCanopyTrees() {
      const { cls, w, h } = ground;
      const { north, south, east, west } = terrainData.bounds;
      const cellLat = (north - south) / h; const cellLng = (east - west) / w;
      const cellM2 = ((terrainData.width * squareSize) / w) * ((terrainData.height * squareSize) / h);
      // OSM's own woods and scrub keep their own trees
      const areas = [];
      const mapped = new Map();   // mapped trees by 8 m world cells
      const MAPPED_CELL = 8;
      for (const f of terrainData.osmFeatures || []) {
        const t = f?.tags || {};
        if (f?.type === 'vegetation' && f.geometry?.length === 1) {
          const [x, y] = geoToWorldPoint(f.geometry[0].lat, f.geometry[0].lng, terrainData, squareSize, 0);
          const k = `${Math.floor(x / MAPPED_CELL)},${Math.floor(y / MAPPED_CELL)}`;
          if (!mapped.has(k)) mapped.set(k, []);
          mapped.get(k).push([x, y]);
          continue;
        }
        if (f?.type !== 'landuse' || !(f.geometry?.length >= 3)) continue;
        const wet = t.natural === 'wetland' ? String(t.wetland || '').toLowerCase() : null;
        if (t.natural === 'wood' || t.natural === 'forest' || t.landuse === 'forest' || t.landuse === 'orchard'
          || t.landcover === 'trees' || t.natural === 'scrub' || t.natural === 'heath' || t.natural === 'shrubbery'
          || t.landcover === 'scrub' || wet !== null) areas.push({ ring: f.geometry, holes: f.holes });
      }
      const covered = rasterizeAreas(areas, w, h, terrainData.bounds);
      const nearMapped = (x, y) => {
        const cx = Math.floor(x / MAPPED_CELL); const cy = Math.floor(y / MAPPED_CELL);
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            for (const [mx, my] of mapped.get(`${cx + dx},${cy + dy}`) || []) {
              if ((mx - x) ** 2 + (my - y) ** 2 < CANOPY_MAPPED_TREE_M ** 2) return true;
            }
          }
        }
        return false;
      };
      const patches = canopyPatches(cls, w, h, covered, Math.max(1, Math.round(CANOPY_MIN_M2 / cellM2)));
      let trees = 0;
      for (let pi = 0; pi < patches.length; pi++) {
      const patch = patches[pi];
      await tick();
        const areaM2 = patch.cells.length * cellM2;
        const seed = hashString(`canopy:${patch.cells[0]}`);
        // spots: a crown's middle (if it is on the crown; a crescent's is
        // not), else cells drawn at random
        const spots = [];
        const middle = Math.floor(patch.cy) * w + Math.floor(patch.cx);
        const count = areaM2 <= CANOPY_SINGLE_M2 ? 1 : Math.max(1, Math.round(areaM2 * CANOPY_TREES_PER_M2 * treeDensityMultiplier));
        if (count === 1 && cls[middle] === CANOPY_CLASS && !covered[middle]) spots.push([patch.cx, patch.cy]);
        for (let k = 0; spots.length < count && k < count * 3; k++) {
          const i = patch.cells[Math.floor(seededRandom(seed + k * 7.31) * patch.cells.length)];
          const x = i % w; const y = (i - x) / w;
          spots.push([x + seededRandom(seed + k * 3.7), y + seededRandom(seed + k * 5.3)]);
        }
        const urban = isUrbanPlace({ id: `canopy:${pi}`, geometry: [{ lat: north - patch.cy * cellLat, lng: west + patch.cx * cellLng }] });
      // a stand's floor (not a yard's lone tree or a town's street trees)
      const floor = areaM2 >= UNDERSTORY_MIN_STAND_M2 && !urban ? understoryGroup(north - patch.cy * cellLat, west + patch.cx * cellLng) : null;
      if (floor) {
        const n = Math.round(areaM2 * UNDERSTORY_PER_M2 * bushDensityMultiplier);
        for (let k = 0; k < n; k++) {
          const i = patch.cells[Math.floor(seededRandom(seed + 9000 + k * 7.77) * patch.cells.length)];
          const gx = (i % w) + seededRandom(seed + 9000 + k * 3.1); const gy = Math.floor(i / w) + seededRandom(seed + 9000 + k * 5.9);
          const point = { lat: north - gy * cellLat, lng: west + gx * cellLng };
          const [x, y] = geoToWorldPoint(point.lat, point.lng, terrainData, squareSize, 0);
          if (inBuildingOrWater(x, y)) continue;
          const choice = chooseTreeItem(floor, { lat: point.lat, lon: point.lng, seed: `canopy:${pi}:f${k}` });
          if (!choice) continue;
          const placement = makeForestPlacement(choice.type, point, terrainData, squareSize, seed + 9000 + k, 1, 1);
          placement.scale = roundTo(choice.scale, 6);
          pushPlacement(placement);
        }
      }
        spots.forEach(([gx, gy], k) => {
          const point = { lat: north - gy * cellLat, lng: west + gx * cellLng };
          const [x, y, z] = geoToWorldPoint(point.lat, point.lng, terrainData, squareSize, 0);
          if (inBuildingOrWater(x, y) || nearMapped(x, y)) return;
          // (the satellite's 'canopy' is often shadow or dark grass on a steep
          // mountainside: only where the land cover sees trees too)
          if (!coverKeeps({ pos: [x, y] }, 'wood', `canopy:${pi}:${k}:wc`)) return;
          const choice = pickTree({ kind: 'tree', tags: {}, point, urban, area: count > 1, seed: `canopy:${pi}:${k}`, elevation: z + baseZ });
          if (!choice) return;
          const placement = makeForestPlacement(choice.type, point, terrainData, squareSize, seed + k, 1, 1);
          placement.scale = roundTo(choice.scale, 6);
          pushPlacement(placement);
          trees++;
        });
      }
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Canopy trees: ${trees} from ${patches.length} ${ground.fromLandCover ? 'land cover (WorldCover tree class, no satellite)' : 'satellite'} canopy patch(es) outside OSM woods.`);
    }
  }

  if (includeRocks) {
    const rockTypes = getRockCandidates(biome);
    for (const feature of terrainData.osmFeatures || []) {
      if (feature.type !== 'landuse') continue;
      await tick();
      const tags = feature.tags || {};
      const isRockArea =
        tags.landuse === 'quarry' ||
        tags.natural === 'bare_rock' ||
        tags.natural === 'rock' ||
        tags.natural === 'scree' ||
        tags.natural === 'shingle';
      if (!isRockArea) continue;
      if (!rockTypes.length) continue;
      const placements = sampleAreaPlacements(
        feature,
        terrainData,
        squareSize,
        rockTypes[hashString(feature.id) % rockTypes.length],
        0.0008,
        140,
        0.8,
        1.25,
        hashString(`${feature.id}:rocks`),
      );
      placements.forEach((placement, idx) => {
        placement.type = rockTypes[(hashString(`${feature.id}:${idx}`) % rockTypes.length)];
        pushPlacement(placement);
      });
    }
  }

  const placementsByType = new Map();
  const allTypes = new Set([
    ...priorityPlacementsByType.keys(),
    ...regularPlacementsByType.keys(),
  ]);

  for (const type of allTypes) {
    const priority = priorityPlacementsByType.get(type) || [];
    const regular = regularPlacementsByType.get(type) || [];
    // (the mapped trees all kept; the cap shared by the rest)
    const own = priority.filter((p) => MAPPED_TREE_PLACEMENTS.has(p));
    const rest = [...priority.filter((p) => !MAPPED_TREE_PLACEMENTS.has(p)), ...regular].slice(0, Math.max(0, exportState.caps.forestPerType - own.length));
    const merged = [...own, ...rest];
    if (merged.length > 0) placementsByType.set(type, merged);
  }

  // (for the report: what the land cover left out)
  if (landCover) placementsByType.landCover = landCover;
  if (underwater.dropped || underwater.kept) placementsByType.underwater = underwater;
  placementsByType.mappedTrees = mappedTrees;
  console.log(`[BeamNG Export Service] Winter Wonderland, trees: ${winter ? `${winterFirs} tree(s) chosen as firs (the conifer group, every tree: mapped species and the local mix set aside; places and mapped sizes kept; the group's Scots pine left out), ${winterBushes} bush(es) as fir bushes` : 'the extra is off, the trees keep their kinds'}.`);
  console.log(`[BeamNG Export Service] Mapped trees (natural=tree points): ${mappedTrees.placed} built where they are mapped${mappedTrees.onOpenGround ? ` (${mappedTrees.onOpenGround} on a court, pitch or pool, kept: mapped trees always stand)` : ''}${mappedTrees.noModel ? `; ${mappedTrees.noModel} with no model in this biome` : ''}; ${mappedTrees.sized} sized from their mapped height or crown diameter (height=*, diameter_crown=*)${mappedTrees.sizeClamped ? `, ${mappedTrees.sizeClamped} held at half or 1.6 times their model, the nearest a model of their kind comes` : ''}, the rest a model of their kind at random.`);
  return placementsByType;
}

/**
 * Serialize forest placement maps into export file descriptors.
 */
export function serializeForestFiles(placementsByType) {
  const files = [];
  for (const [type, placements] of placementsByType.entries()) {
    if (!placements.length) continue;
    files.push({
      path: `forest/${type}.forest4.json`,
      contents: toNDJSON(placements),
    });
  }
  return files;
}

/**
 * Build the line-delimited object list for main.forestbrushes4.json.
 *
 * For each placed forest item type, emit a ForestBrush container plus one
 * ForestBrushElement that references the matching ForestItemData. This makes
 * the World Editor Forest tool palette usable (the editor can re-paint the
 * same item types the export placed) instead of shipping an empty group.
 *
 * The trailing ForestBrushGroup SimGroup mirrors the official template
 * (refs/MapNG_template/levels/mapng_template/main.forestbrushes4.json).
 *
 * @param {string[]} itemNames managed ForestItemData keys actually placed
 * @returns {object[]} objects to serialize with toNDJSON
 */
export function buildForestBrushItems(itemNames) {
  const items = [];
  for (const name of itemNames) {
    const brushName = `ForestBrush_${name}`;
    items.push({
      name: brushName,
      internalName: name,
      class: 'ForestBrush',
      persistentId: generatePersistentId(),
      __parent: 'ForestBrushGroup',
    });
    // No `name` on elements: sim object names are global, and naming the
    // element after its ForestItemData collides with that object on level
    // load. Vanilla brushes carry only internalName + forestItemData.
    items.push({
      internalName: name,
      class: 'ForestBrushElement',
      persistentId: generatePersistentId(),
      __parent: brushName,
      forestItemData: name,
      scaleMin: 0.85,
      scaleMax: 1.25,
    });
  }
  // The engine auto-creates ForestBrushGroup, but the official template ships
  // the SimGroup explicitly; keep parity for predictable editor behavior.
  items.push({
    name: 'ForestBrushGroup',
    class: 'SimGroup',
    persistentId: generatePersistentId(),
  });
  return items;
}

/**
 * Build GroundCover objects used to render broad grass coverage in BeamNG.
 */
export function buildGroundCoverObjects(terrainData, squareSize, includeTrees, biome) {
  if (!includeTrees) return [];
  const groundCover = getGroundCoverProfile(biome);
  const grassClumpScale = Math.max(1, Math.sqrt(BEAMNG_GRASS_DENSITY_MULTIPLIER));
  const widthMeters = terrainData.width * squareSize;
  const heightMeters = terrainData.height * squareSize;
  // Cap the camera-relative render radius: 0.85× the world size (the old value)
  // drew grass billboards out to ~870 m on a 1 km map — the single biggest
  // vegetation GPU cost. ~160 m matches official-level groundcover ranges.
  const mapRadius = Math.max(60, Math.min(
    BEAMNG_GROUNDCOVER_MAX_RADIUS,
    roundTo(Math.min(widthMeters, heightMeters) * 0.85, 3),
  ));
  const centerHeight = getTerrainHeightWorld(
    (terrainData.bounds.north + terrainData.bounds.south) * 0.5,
    (terrainData.bounds.east + terrainData.bounds.west) * 0.5,
    terrainData,
  );

  const grassFeatures = (terrainData.osmFeatures || []).filter((feature) => {
    if (feature.type !== 'landuse') return false;
    if (!Array.isArray(feature.geometry) || feature.geometry.length < 3) return false;
    const tags = feature.tags || {};
    return (
      tags.landuse === 'grass'
      || tags.landuse === 'meadow'
      || tags.landuse === 'village_green'
      || tags.landuse === 'recreation_ground'
      || tags.landcover === 'grass'
      || tags.natural === 'grassland'
      || tags.leisure === 'park'
      || tags.leisure === 'garden'
      || tags.leisure === 'pitch'
      || tags.surface === 'grass'
    );
  });

  if (biome?.levelName === 'mapng_template') {
    const templateTypesLongGrass = [
      { billboardUVs: [0, 0, 0.545454562, 0.489090919], layer: 'Grass', probability: 0.300000012, sizeMax: 0.349999994, sizeMin: 0.200000003, windScale: 0.0500000007 },
      { billboardUVs: [0.541666687, 0, 0.458333343, 0.487500012], clumpRadius: 2, layer: 'Grass', probability: 1, sizeMax: 0.400000006, sizeMin: 0.200000003, windScale: 0.0500000007 },
      { billboardUVs: [0, 0.497916669, 0.641666651, 0.487500012], layer: 'Grass', probability: 1, sizeMax: 0.349999994, sizeMin: 0.200000003, windScale: 0.0500000007 },
      { billboardUVs: [0.649999976, 0.502083361, 0.349999994, 0.491666675], layer: 'Grass', probability: 1, sizeMax: 0.300000012, sizeMin: 0.200000003, windScale: 0.0500000007 },
      { billboardUVs: [0.514583349, 0.0078125, 0.485416681, 0.464843988], probability: 0.400000006, sizeMax: 0.400000006, sizeMin: 0.300000012, windScale: 0.0500000007 },
      { billboardUVs: [0, 0, 0.550000012, 0.490999997], probability: 0.200000003, sizeMax: 0.300000012, sizeMin: 0.25, windScale: 0.0500000007 },
      { billboardUVs: [0.668749988, 0.522833228, 0.331250012, 0.466833383], probability: 0.300000012, sizeMax: 0.25, sizeMin: 0.200000003, windScale: 0.0500000007 },
      { billboardUVs: [0.496093988, 0.75, 0.503906012, 0.25], probability: null, sizeMax: 0.100000001, sizeMin: 0.0799999982, windScale: 0.0500000007 },
    ];
    const templateTypesFlowerGrass = [
      { billboardUVs: [0.808593988, 0.398436993, 0.191405997, 0.226560995], clumpExponent: null, clumpRadius: null, layer: 'Flowers', probability: 0.300000012, sizeMax: 0.449999988, sizeMin: 0.300000012, windScale: 0.200000003 },
      { billboardUVs: [0.644531012, 0.402345002, 0.203124002, 0.218749002], clumpExponent: -0.300000012, clumpRadius: 0.5, layer: 'Flowers', maxClumpCount: 2, minClumpCount: 2, probability: 0.5, sizeMax: 0.449999988, sizeMin: 0.349999994, windScale: 0.200000003 },
      { billboardUVs: [0, 0.359504849, 0.18020834, 0.205990344], clumpExponent: null, clumpRadius: null, layer: 'Flowers', maxClumpCount: 4, minClumpCount: 3, probability: 0.00999999978, sizeMax: 0.5, sizeMin: 0.419999987, windScale: 0.100000001 },
      { billboardUVs: [0.157237172, 0.704189062, 0.243769377, 0.289538532], clumpExponent: null, clumpRadius: 0.5, maxClumpCount: 4, minClumpCount: 2, probability: 0.100000001, sizeMax: 0.550000012, sizeMin: 0.449999988, windScale: 0.100000001 },
      { billboardUVs: [0.327467173, 0.367344826, 0.30659467, 0.317013353], clumpExponent: -0.100000001, clumpRadius: null, maxClumpCount: 5, minClumpCount: 2, probability: 0.150000006, sizeMax: 0.800000012, sizeMin: 0.5, windScale: 0.200000003 },
      {}, {}, {},
    ];

    const templateObjects = [];
    const emitTemplateCover = ({ centerLat, centerLng, radius, areaSqM, material, types, seed }) => {
      const [x, y] = geoToWorldPoint(centerLat, centerLng, terrainData, squareSize, 0);
      templateObjects.push({
        __parent: 'vegetation',
        class: 'GroundCover',
        name: `mapng_template_cover_${templateObjects.length + 1}`,
        persistentId: generatePersistentId(),
        position: [roundTo(x, 3), roundTo(y, 3), roundTo(getTerrainHeightWorld(centerLat, centerLng, terrainData), 3)],
        material,
        Types: types,
        dissolveRadius: Math.max(30, roundTo(radius * 0.75, 3)),
        gridSize: gridSizeForCover(radius, Math.min(400000, Math.max(90000, Math.round(areaSqM * 1.9)))),
        maxBillboardTiltAngle: 60,
        maxElements: Math.min(400000, Math.max(90000, Math.round(areaSqM * 1.9))),
        noShapes: true,
        radius: roundTo(radius, 3),
        seed,
        shapeCullRadius: roundTo(Math.max(29, radius * 0.98), 3),
        shapesCastShadows: false,
        windGustFrequency: 0.100000001,
        windGustLength: 0.5,
        windGustStrength: 0.0500000007,
        windTurbulenceFrequency: 0.5,
        windTurbulenceStrength: 0.100000001,
      });
    };

    // One cover per material, not per polygon: covers fill around the camera
    // (see the note above the base path's return), so per-polygon copies
    // stacked full layers. The largest matching area sets the density.
    const byMaterial = new Map();
    for (const feature of grassFeatures) {
      const ring = isClosedRing(feature.geometry) ? feature.geometry.slice(0, -1) : feature.geometry;
      if (ring.length < 3) continue;
      let centerLat = 0;
      let centerLng = 0;
      const worldPoints = [];
      for (const pt of ring) {
        centerLat += pt.lat;
        centerLng += pt.lng;
        worldPoints.push(geoToWorldPoint(pt.lat, pt.lng, terrainData, squareSize, 0));
      }
      centerLat /= ring.length;
      centerLng /= ring.length;

      let areaSqM = 0;
      for (let i = 0; i < worldPoints.length; i++) {
        const a = worldPoints[i];
        const b = worldPoints[(i + 1) % worldPoints.length];
        areaSqM += (a[0] * b[1]) - (b[0] * a[1]);
      }
      areaSqM = Math.abs(areaSqM) * 0.5;
      if (!Number.isFinite(areaSqM) || areaSqM < 180) continue;

      const radius = Math.max(24, Math.min(130, Math.sqrt(areaSqM / Math.PI) * 1.1));
      const tags = feature.tags || {};
      const isFlowerLike = tags.landuse === 'meadow' || tags.leisure === 'garden';
      const material = isFlowerLike ? 'GC_Flowers_1' : (byMaterial.size % 2 === 0 ? 'GC_Grass_close' : 'GC_Grass_close_2');
      const seen = byMaterial.get(material);
      if (!seen || areaSqM > seen.areaSqM) {
        byMaterial.set(material, {
          centerLat,
          centerLng,
          radius,
          areaSqM,
          material,
          types: isFlowerLike ? templateTypesFlowerGrass : templateTypesLongGrass,
        });
      }
    }
    for (const cover of byMaterial.values()) emitTemplateCover({ ...cover, seed: 10 + templateObjects.length });

    if (templateObjects.length === 0) {
      emitTemplateCover({
        centerLat: (terrainData.bounds.north + terrainData.bounds.south) * 0.5,
        centerLng: (terrainData.bounds.east + terrainData.bounds.west) * 0.5,
        radius: 80,
        areaSqM: Math.max(25000, widthMeters * heightMeters * 0.08),
        material: 'GC_Grass_close',
        types: templateTypesLongGrass,
        seed: 17,
      });
    }

    return templateObjects;
  }

  const buildGrassTypes = (scaleMultiplier = 1) => {
    const clumpScale = grassClumpScale * scaleMultiplier;
    const grassTypes = [
      {
        billboardUVs: [0.496093988, 0, 0.503906012, 0.47656101],
        clumpRadius: 1.5,
        layer: groundCover.terrainLayer,
        maxClumpCount: Math.round(10 * clumpScale),
        minClumpCount: Math.round(4 * clumpScale),
        probability: 1,
        sizeMax: 0.7,
        sizeMin: 0.42,
        windScale: 0.08,
      },
      {
        billboardUVs: [0, 0, 0.507812023, 0.488281012],
        layer: groundCover.terrainLayer,
        maxClumpCount: Math.round(8 * clumpScale),
        minClumpCount: Math.round(3 * clumpScale),
        probability: 0.7,
        sizeMax: 0.65,
        sizeMin: 0.38,
        windScale: 0.08,
      },
      {
        billboardUVs: [0, 0.50781101, 0.5, 0.49218899],
        layer: groundCover.terrainLayer,
        maxClumpCount: Math.round(7 * clumpScale),
        minClumpCount: Math.round(3 * clumpScale),
        probability: 0.55,
        sizeMax: 0.58,
        sizeMin: 0.34,
        windScale: 0.08,
      },
      {
        billboardUVs: [0.5, 0.503906012, 0.5, 0.496093988],
        clumpRadius: 0.35,
        layer: groundCover.terrainLayer,
        maxClumpCount: Math.round(8 * clumpScale),
        minClumpCount: Math.round(3 * clumpScale),
        probability: 0.45,
        sizeMax: 0.52,
        sizeMin: 0.32,
        windScale: 0.08,
      },
    ];
    // The hardcoded UVs above are calibrated to east_coast's grass atlas. Each biome's
    // grass texture lays its sprites out differently, so applying these rects to another
    // biome's texture lands the billboard's base on empty padding → the grass floats
    // above the terrain. When the biome profile supplies bottom-anchored sub-rects, use
    // them (cycling if fewer than the slot count) so every billboard plants on the ground.
    const sprites = groundCover.grassSprites;
    if (Array.isArray(sprites) && sprites.length) {
      grassTypes.forEach((type, i) => {
        type.billboardUVs = sprites[i % sprites.length];
      });
    }
    const sizeScale = groundCover.sizeScale ?? 1;
    if (sizeScale !== 1) {
      grassTypes.forEach((type) => {
        type.sizeMin = roundTo(type.sizeMin * sizeScale, 3);
        type.sizeMax = roundTo(type.sizeMax * sizeScale, 3);
      });
    }
    return [...grassTypes, {}, {}, {}, {}];
  };

  const baseCoverMaxElements = Math.min(
    BEAMNG_MAX_GROUNDCOVER_ELEMENTS,
    Math.max(
      180000,
      Math.round(((widthMeters * heightMeters) / 3.2) * BEAMNG_GRASS_DENSITY_MULTIPLIER),
    ),
  );
  const groundCoverObjects = [{
    __parent: 'vegetation',
    class: 'GroundCover',
    name: 'mapng_grass_cover',
    persistentId: generatePersistentId(),
    position: [0, 0, roundTo(centerHeight, 3)],
    material: groundCover.materialName,
    gridSize: gridSizeForCover(mapRadius, baseCoverMaxElements),
    radius: mapRadius,
    // Fade only near the placement edge so grass stays visible far out, instead
    // of dissolving at ~0.65·radius.
    dissolveRadius: Math.max(80, roundTo(mapRadius * 0.92, 3)),
    shapeCullRadius: mapRadius,
    maxBillboardTiltAngle: 40,
    maxElements: baseCoverMaxElements,
    windGustLength: 1.7,
    windGustStrength: 0.1,
    // windGustFrequency drives gust recurrence and windTurbulenceStrength gives
    // the turbulence an amplitude — without the latter, windTurbulenceFrequency
    // alone produced no sway. Gentle values matched to the template-cover path;
    // stronger sway noticeably loads the GPU near dense grass.
    windGustFrequency: 0.1,
    windTurbulenceFrequency: 0.2,
    windTurbulenceStrength: 0.05,
    seed: 11,
    Types: buildGrassTypes(1),
  }];

  // ── Variety covers (east_coast_usa recipe) ─────────────────────────────────
  // Official levels layer several billboard covers with different atlases and
  // terrain-layer bindings instead of one uniform grass sheet. The UV rects
  // below are lifted from east_coast_usa's GroundCover objects (Weed2,
  // Forest_weed, Daisies, buttercups, small_grass_*); materials are the shared
  // core-asset defs from beamngRuntimeMaterialCatalog. Bindings:
  //  - 'Grass'     gets sparse weeds + occasional flowers on top of the grass.
  //  - 'DirtGrass' (OSM scrub/heath) gets dense weed clumps + dry short grass
  //    instead of lawn billboards.
  const varietyRadius = Math.max(60, Math.min(100, mapRadius));
  const varietyWind = {
    windGustLength: 1.7, windGustStrength: 0.1, windGustFrequency: 0.1,
    windTurbulenceFrequency: 0.2, windTurbulenceStrength: 0.05,
  };
  const weedElements = Math.min(220000, Math.max(60000, Math.round(baseCoverMaxElements * 0.5)));
  groundCoverObjects.push({
    __parent: 'vegetation',
    class: 'GroundCover',
    name: 'mapng_weed_cover',
    persistentId: generatePersistentId(),
    position: [0, 0, roundTo(centerHeight, 3)],
    material: 'mapng_gc_undergrowth',
    gridSize: gridSizeForCover(varietyRadius, weedElements),
    radius: varietyRadius,
    dissolveRadius: Math.max(50, roundTo(varietyRadius * 0.88, 3)),
    shapeCullRadius: varietyRadius,
    maxBillboardTiltAngle: 40,
    maxElements: weedElements,
    seed: 23,
    ...varietyWind,
    Types: [
      { billboardUVs: [0.40625, 0.707032025, 0.144529998, 0.128904998], layer: 'Grass',
        clumpExponent: -0.2, maxClumpCount: 4, minClumpCount: 2, probability: 0.45,
        sizeMax: 0.4, sizeMin: 0.2, windScale: 0.05 },
      { billboardUVs: [0.421875, 0.835937977, 0.140625998, 0.136718005], layer: 'Grass',
        clumpExponent: -0.2, maxClumpCount: 4, minClumpCount: 2, probability: 0.35,
        sizeMax: 0.4, sizeMin: 0.2, windScale: 0.05 },
      { billboardUVs: [0.410156012, 0.703125, 0.144530997, 0.128905997], layer: 'DirtGrass',
        clumpRadius: 3, maxClumpCount: 6, minClumpCount: 3, probability: 1,
        sizeMax: 0.6, sizeMin: 0.3, windScale: 0.05 },
      { billboardUVs: [0.417968005, 0.839843988, 0.148438007, 0.160155997], layer: 'DirtGrass',
        clumpExponent: -0.1, maxClumpCount: 5, minClumpCount: 2, probability: 1,
        sizeMax: 0.6, sizeMin: 0.3, windScale: 0.05 },
      {}, {}, {}, {},
    ],
  });

  // Daisies + buttercups are an East Coast meadow look; dry biomes opt out.
  const flowerElements = 40000;
  if (groundCover.flowers !== false) groundCoverObjects.push({
    __parent: 'vegetation',
    class: 'GroundCover',
    name: 'mapng_flower_cover',
    persistentId: generatePersistentId(),
    position: [0, 0, roundTo(centerHeight, 3)],
    material: 'mapng_gc_undergrowth',
    gridSize: gridSizeForCover(varietyRadius, flowerElements),
    radius: varietyRadius,
    dissolveRadius: Math.max(50, roundTo(varietyRadius * 0.88, 3)),
    shapeCullRadius: varietyRadius,
    maxBillboardTiltAngle: 40,
    maxElements: flowerElements,
    seed: 29,
    ...varietyWind,
    Types: [
      // Daisies + buttercups, kept rare so fields read green with accents.
      { billboardUVs: [0.199219003, 0.359376013, 0.140625, 0.128905997], layer: 'Grass',
        clumpExponent: 3, clumpRadius: 0.5, maxClumpCount: 4, minClumpCount: 2, probability: 1,
        sizeMax: 0.5, sizeMin: 0.3, windScale: 0.05 },
      { billboardUVs: [0.808593988, 0.398436993, 0.191405997, 0.226560995], layer: 'Grass',
        clumpRadius: 0.5, maxClumpCount: 4, minClumpCount: 2, probability: 0.5,
        sizeMax: 0.5, sizeMin: 0.4, windScale: 0.2 },
      { billboardUVs: [0.644531012, 0.402345002, 0.203124002, 0.218749002], layer: 'Grass',
        clumpRadius: 0.5, maxClumpCount: 4, minClumpCount: 2, probability: 0.35,
        sizeMax: 0.5, sizeMin: 0.4, windScale: 0.2 },
      {}, {}, {}, {}, {},
    ],
  });

  const dryGrassElements = Math.min(180000, Math.max(50000, Math.round(baseCoverMaxElements * 0.4)));
  groundCoverObjects.push({
    __parent: 'vegetation',
    class: 'GroundCover',
    name: 'mapng_dry_grass_cover',
    persistentId: generatePersistentId(),
    position: [0, 0, roundTo(centerHeight, 3)],
    material: 'mapng_gc_grass_dry',
    gridSize: gridSizeForElements(dryGrassElements),
    radius: varietyRadius,
    dissolveRadius: Math.max(50, roundTo(varietyRadius * 0.88, 3)),
    shapeCullRadius: varietyRadius,
    maxBillboardTiltAngle: 40,
    maxElements: dryGrassElements,
    seed: 31,
    ...varietyWind,
    Types: [
      // (the texture holds four tufts, two in each row: a billboard takes one. Given a whole row, every
      // billboard showed two tufts side by side, squeezed: a BeamNG artist, "you have some bug in groundcover
      // that uses full uv scale but you get 4 grass inside texture")
      ...[0, 0.5].flatMap((u) => [
        { billboardUVs: [u, 0.0078125, 0.5, 0.464843988], layer: 'DirtGrass',
          clumpRadius: 2, maxClumpCount: 6, minClumpCount: 2, probability: 1,
          sizeMax: 0.45, sizeMin: 0.22, windScale: 0.1 },
        { billboardUVs: [u, 0.505124986, 0.5, 0.472656012], layer: 'DirtGrass',
          clumpExponent: -0.5, maxClumpCount: 4, minClumpCount: 2, probability: 0.8,
          sizeMax: 0.4, sizeMin: 0.2, windScale: 0.1 },
      ]),
      { billboardUVs: [0, 0.507812977, 0.5, 0.390625], layer: 'Dirt',
        clumpExponent: -0.5, maxClumpCount: 4, minClumpCount: 2, probability: 0.4,
        sizeMax: 0.4, sizeMin: 0.25, windScale: 0.2 },
      {}, {}, {},
    ],
  });

  // Lawns (parks, greens, cemeteries, golf fairways: the Lawn layer) get
  // only mown grass a few cm tall, none of the long field grass above.
  const lawnElements = Math.min(160000, Math.max(40000, Math.round(baseCoverMaxElements * 0.35)));
  groundCoverObjects.push({
    __parent: 'vegetation',
    class: 'GroundCover',
    name: 'mapng_lawn_cover',
    persistentId: generatePersistentId(),
    position: [0, 0, roundTo(centerHeight, 3)],
    material: 'mapng_gc_grass_mown',
    gridSize: gridSizeForElements(lawnElements),
    radius: varietyRadius,
    dissolveRadius: Math.max(50, roundTo(varietyRadius * 0.88, 3)),
    shapeCullRadius: varietyRadius,
    maxBillboardTiltAngle: 40,
    maxElements: lawnElements,
    seed: 41,
    ...varietyWind,
    Types: [
      // (one tuft of the texture's four to a billboard, as the dry grass above)
      ...[0, 0.5].flatMap((u) => [
        { billboardUVs: [u, 0.0078125, 0.5, 0.464843988], layer: 'Lawn',
          clumpRadius: 1, maxClumpCount: 6, minClumpCount: 3, probability: 1,
          sizeMax: 0.16, sizeMin: 0.08, windScale: 0.05 },
        { billboardUVs: [u, 0.505124986, 0.5, 0.472656012], layer: 'Lawn',
          clumpRadius: 1, maxClumpCount: 5, minClumpCount: 2, probability: 0.8,
          sizeMax: 0.14, sizeMin: 0.07, windScale: 0.05 },
      ]),
      {}, {}, {}, {},
    ],
  });

  // No per-field covers: a GroundCover fills cells around the CAMERA wherever
  // its terrain layer matches (official GroundCover docs) and ignores its
  // position, so one per OSM grass polygon stacked another full grass layer
  // under the car for every field (up to 48; ~600 billboards/m² near the
  // camera in a Mesa export vs vanilla's ≤50, a GPU overdraw sink). OSM grass
  // areas are painted onto the Grass layer, which the base cover already fills.
  return groundCoverObjects;
}
