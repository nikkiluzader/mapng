// The level export's shared helpers: the level's frame (world coordinates, terrain size), ids and names,
// rounding and number formatting, small geometry and the region a country belongs to.
// Moved out of exportBeamNGLevel.js unchanged.
import { frameUV, isTurned, levelLatLng } from './mapFrame.js';
import { getTerrainHeightWorld } from './terrainLookup.js';
import { fastHypot } from './fastMath.js';

export const BEAMNG_EXPORT_SERVICE_LOG = '[BeamNG Export Service]';

/**
 * Sanitize user input to a deterministic BeamNG level id.
 * Rules: lowercase snake_case, no leading digit, max 64 chars.
 */
export function sanitizeLevelId(name) {
  let sanitized = String(name || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (!sanitized) return 'mapng_level';
  if (/^[0-9]/.test(sanitized)) sanitized = `mapng_${sanitized}`;
  if (sanitized.length > 64) sanitized = sanitized.slice(0, 64).replace(/_+$/g, '');

  return sanitized || 'mapng_level';
}

/**
 * Generate a UUID v4 string for use as a BeamNG persistentId.
 * BeamNG uses these to track scene objects across editor save/load cycles.
 */
export function generatePersistentId() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

/**
 * Check whether a {lat,lng} point lies inside inclusive geographic bounds.
 */
function pointInBounds(pt, bounds) {
  return (
    pt &&
    pt.lat <= bounds.north &&
    pt.lat >= bounds.south &&
    pt.lng >= bounds.west &&
    pt.lng <= bounds.east
  );
}

// Whether the segment a-b crosses the bounds (Liang-Barsky clip in lat/lng).
function segmentCrossesBounds(a, b, bounds) {
  if (!a || !b) return false;
  let t0 = 0; let t1 = 1;
  const dx = b.lng - a.lng; const dy = b.lat - a.lat;
  for (const [p, q] of [[-dx, a.lng - bounds.west], [dx, bounds.east - a.lng], [-dy, a.lat - bounds.south], [dy, bounds.north - a.lat]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return true;
}

/**
 * Keep only OSM features whose geometry intersects the provided bounds:
 * a point in bounds, or a segment crossing them (a bridge's long span over a
 * river with its vertices on either bank, outside the area, was dropped
 * whole: Brooklyn Bridge in an export centred on the river).
 */
export function filterOSMFeaturesToBounds(features, bounds) {
  if (!Array.isArray(features)) return [];
  return features.filter((feature) => {
    const g = feature?.geometry;
    if (!Array.isArray(g) || g.length === 0) return false;
    return g.some((pt, i) => pointInBounds(pt, bounds) || (i > 0 && segmentCrossesBounds(g[i - 1], pt, bounds)));
  });
}

/**
 * Compute terrain square size (meters per grid square) from bounds.
 */
export function computeSquareSize(terrainData) {
  // Prefer an explicit per-pixel ground resolution. Standard exports carry
  // `metersPerPixel`; custom elevation uploads carry `processingMetersPerPixel`
  // (the resolution the heightmap was resampled to). Either one ties the BeamNG
  // square size — and therefore the surrounding-backdrop scale, which is derived
  // from worldSize = size · squareSize — directly to the processing resolution.
  // Only when neither is present do we fall back to deriving it from bounds.
  const explicitMpp = [terrainData?.metersPerPixel, terrainData?.processingMetersPerPixel]
    .map(Number)
    .find((v) => Number.isFinite(v) && v > 0);
  if (explicitMpp != null) {
    return Math.round(explicitMpp * 100) / 100;
  }

  const { bounds, width } = terrainData;
  const centerLat = (bounds.north + bounds.south) / 2;
  const latRad = (centerLat * Math.PI) / 180;
  const metersPerDegreeLng = 111320 * Math.cos(latRad);
  // (a turned map's own width: services/mapFrame.js)
  const realWidthMeters = isTurned(bounds) ? bounds.frame.wM : (bounds.east - bounds.west) * metersPerDegreeLng;
  return Math.round((realWidthMeters / width) * 100) / 100;
}

/**
 * BeamNG TerrainBlock expects square power-of-two terrain dimensions.
 * Pick the largest power-of-two that fits within the source dimensions.
 */
export function computeBeamNGTerrainSize(width, height) {
  const minDim = Math.floor(Math.min(width, height));
  if (!Number.isFinite(minDim) || minDim < 2) return minDim;
  return 2 ** Math.floor(Math.log2(minDim));
}

// Map a BeamNG country key (e.g. "levels.common.country.usa") to an info.json
// `region` identifier and a sensible `roadRules.turnOnRed` default. Region is a
// camelCase identifier per Level-Metadata.md (e.g. "northAmerica"). turnOnRed is
// only commonly legal in North America; everything else defaults to the documented
// `false`.
const COUNTRY_REGION_MAP = [
  { match: /(usa|united_states|canada|mexico)/, region: 'northAmerica' },
  { match: /(brazil|argentina|chile|colombia|peru)/, region: 'southAmerica' },
  { match: /(japan|china|korea|india|thailand|indonesia|singapore)/, region: 'asia' },
  { match: /(australia|new_zealand)/, region: 'oceania' },
  { match: /(egypt|nigeria|kenya|south_africa|morocco)/, region: 'africa' },
  // Default bucket for the many European country keys (italy, germany, france, …).
  { match: /(italy|germany|france|spain|uk|united_kingdom|england|netherlands|belgium|sweden|norway|poland|austria|switzerland|europe)/, region: 'europe' },
];

// Natural Earth UN regions (country_rules.json) → info.json region ids.
const UN_REGION_TO_LEVEL_REGION = {
  Europe: 'europe', Asia: 'asia', Africa: 'africa', Oceania: 'oceania',
};

export function getRegionForCountry(country, roadRules = null) {
  if (roadRules?.region === 'Americas') {
    return roadRules.countryCode === 'US' || roadRules.countryCode === 'CA' || roadRules.countryCode === 'MX'
      ? 'northAmerica' : 'southAmerica';
  }
  if (UN_REGION_TO_LEVEL_REGION[roadRules?.region]) return UN_REGION_TO_LEVEL_REGION[roadRules.region];
  const key = String(country ?? '').toLowerCase();
  for (const { match, region } of COUNTRY_REGION_MAP) {
    if (match.test(key)) return region;
  }
  return 'northAmerica';
}

export function getTurnOnRedForCountry(country) {
  // Right-turn-on-red is broadly legal in the US/Canada and rare elsewhere.
  return /(usa|united_states|canada)/.test(String(country ?? '').toLowerCase());
}

/**
 * Convert a WGS84 coordinate to BeamNG world-space [x, y, z].
 * Z is meters above the terrain's minimum elevation (+ offset).
 */
export function geoToWorld(lat, lng, terrainData, squareSize, zOffset = 3) {
  const { bounds, width, height, heightMap, minHeight } = terrainData;
  const size = width;
  const worldSize = size * squareSize;

  // (along a turned map's own axes: services/mapFrame.js frameUV)
  const uv = frameUV(bounds, lat, lng);
  const u = Math.max(0, Math.min(1, uv.u));
  // v=0 is north (top of heightMap), v=1 is south
  const v = Math.max(0, Math.min(1, uv.v));

  // Bilinear interpolation — matches BeamNG's own terrain height calculation,
  // preventing spawn/road positions from landing inside terrain peaks that fall
  // between heightmap samples.
  // (the game's grid: services/terrainLookup.js)
  const fx = Math.max(0, Math.min(width - 1, u * width));
  const fy = Math.max(0, Math.min(height - 1, v * height - 1));
  const c0 = Math.min(width - 1, Math.floor(fx));
  const c1 = Math.min(width - 1, c0 + 1);
  const r0 = Math.min(height - 1, Math.floor(fy));
  const r1 = Math.min(height - 1, r0 + 1);
  const tx = fx - c0;
  const ty = fy - r0;
  const sanitizeHeight = (h) => (Number.isFinite(h) && h > -10000 ? h : minHeight);
  const h00 = sanitizeHeight(heightMap[r0 * width + c0]);
  const h10 = sanitizeHeight(heightMap[r0 * width + c1]);
  const h01 = sanitizeHeight(heightMap[r1 * width + c0]);
  const h11 = sanitizeHeight(heightMap[r1 * width + c1]);
  const worldH = (h00 * (1 - tx) * (1 - ty) + h10 * tx * (1 - ty) + h01 * (1 - tx) * ty + h11 * tx * ty) - minHeight;

  // X = east, Y = north (BeamNG convention)
  const worldX = (u - 0.5) * worldSize;
  const worldY = (0.5 - v) * worldSize;

  return [
    Math.round(worldX * 10) / 10,
    Math.round(worldY * 10) / 10,
    Math.round((worldH + zOffset) * 10) / 10,
  ];
}

/**
 * Liang-Barsky clip of segment (u0,v0)→(u1,v1) against the axis-aligned box
 * [lo,hi]×[lo,hi].  Returns [tEnter, tExit] ∈ [0,1] or null if no intersection.
 */
export function lbClip(u0, v0, u1, v1, lo, hi) {
  let tEnter = 0, tExit = 1;
  const du = u1 - u0, dv = v1 - v0;
  for (const [p, q] of [[-du, u0 - lo], [du, hi - u0], [-dv, v0 - lo], [dv, hi - v0]]) {
    if (Math.abs(p) < 1e-12) { if (q < 0) return null; }
    else if (p < 0) tEnter = Math.max(tEnter, q / p);
    else            tExit  = Math.min(tExit,  q / p);
  }
  return tEnter <= tExit + 1e-12 ? [tEnter, tExit] : null;
}

/** Linearly interpolate between two {lat,lng} points at parameter t. */
export function lerpLatLng(a, b, t) {
  return { lat: a.lat + t * (b.lat - a.lat), lng: a.lng + t * (b.lng - a.lng) };
}

/** Distance from (x, y) to a polyline [[x, y]...]. */
export function distanceToLine(xy, x, y) {
  let best = Infinity;
  for (let i = 0; i + 1 < xy.length; i++) {
    const vx = xy[i + 1][0] - xy[i][0]; const vy = xy[i + 1][1] - xy[i][1];
    const L2 = vx * vx + vy * vy || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - xy[i][0]) * vx + (y - xy[i][1]) * vy) / L2));
    best = Math.min(best, fastHypot(xy[i][0] + vx * t - x, xy[i][1] + vy * t - y));
  }
  return best;
}

export const pathLength = (xy) => xy.reduce((n, p, i) => (i ? n + fastHypot(p[0] - xy[i - 1][0], p[1] - xy[i - 1][1]) : 0), 0);

/**
 * Round a number to a fixed number of decimal places.
 */
export function roundTo(value, places = 3) {
  const f = 10 ** places;
  return Math.round(value * f) / f;
}

/**
 * Format a finite number with fixed decimals, otherwise return "n/a".
 */
export function formatNumber(value, places = 3) {
  if (!Number.isFinite(value)) return 'n/a';
  return Number(value).toFixed(places);
}

/**
 * Format truthy/falsey values as Yes/No for report output.
 */
export function formatBool(value) {
  return value ? 'Yes' : 'No';
}

/**
 * Format a Date instance as ISO-8601, otherwise return "n/a".
 */
export function formatIsoTimestamp(value) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) return 'n/a';
  return value.toISOString();
}

/**
 * Format a duration in ms with human-readable units.
 */
export function formatDurationMs(value) {
  if (!Number.isFinite(value)) return 'n/a';
  if (value >= 1000) return `${(value / 1000).toFixed(2)} s`;
  return `${Math.round(value)} ms`;
}

/**
 * Format a byte count as B / KB / MB / GB for progress and report output.
 */
export function formatBytes(value) {
  if (!Number.isFinite(value) || value < 0) return 'n/a';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = value;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u++; }
  return `${u === 0 ? v : v.toFixed(v >= 100 ? 0 : 1)} ${units[u]}`;
}

/**
 * Convert square meters to square kilometers for report display.
 */
export function metersToKm2(value) {
  if (!Number.isFinite(value)) return 'n/a';
  return (value / 1_000_000).toFixed(3);
}

/**
 * Clamp a numeric value to the inclusive [min, max] range.
 */
export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * Check whether a point array forms a closed lat/lng ring.
 */
export function isClosedRing(points) {
  if (!Array.isArray(points) || points.length < 4) return false;
  const a = points[0];
  const b = points[points.length - 1];
  return a.lat === b.lat && a.lng === b.lng;
}

export function inRingXY(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]; const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}


/**
 * Sample terrain height (relative to minHeight, like geoToWorldPoint's Z) at a
 * world-space X/Y position. Inverse of geoToWorldPoint's planar mapping:
 *   worldX = (u - 0.5) * worldSize ; worldY = (0.5 - v) * worldSize.
 */
export function getTerrainHeightAtWorldXY(worldX, worldY, terrainData, squareSize) {
  const { bounds, width } = terrainData;
  const worldSize = width * squareSize;
  const { lat, lng } = levelLatLng(bounds, worldX, worldY, worldSize);
  return getTerrainHeightWorld(lat, lng, terrainData);
}

/**
 * Build a 3x3 Z-up rotation matrix from yaw radians.
 */
export function rotationMatrixFromYaw(yaw) {
  const c = roundTo(Math.cos(yaw), 6);
  const s = roundTo(Math.sin(yaw), 6);
  return [c, s, 0, -s, c, 0, 0, 0, 1];
}

/**
 * A barrier panel's rotation: its run heading `yaw` tilted up by `pitch`
 * (radians) to follow the ground, the mesh turned by `assetYaw` within that
 * run (a mesh laid along its local Y). Rows are the local axes in world space,
 * as rotationMatrixFromYaw's; West Coast USA tilts its guardrails so.
 */
export function rotationMatrixFromYawPitch(yaw, pitch, assetYaw = 0) {
  const cy = Math.cos(yaw); const sy = Math.sin(yaw);
  const cp = Math.cos(pitch); const sp = Math.sin(pitch);
  const run = [cp * cy, cp * sy, sp];
  const left = [-sy, cy, 0];
  const up = [-sp * cy, -sp * sy, cp];
  const co = Math.cos(assetYaw); const so = Math.sin(assetYaw);
  const x = run.map((v, i) => co * v + so * left[i]);
  const y = run.map((v, i) => -so * v + co * left[i]);
  return [...x, ...y, ...up].map((v) => roundTo(v, 6));
}

/**
 * Sanitize a SimObject name for BeamNG/Torque constraints.
 * Name must not start with a digit and should stay compact.
 */
export function sanitizeBeamNGObjectName(value, fallback = 'road') {
  const ascii = String(value || '')
    .normalize('NFKD')
    .replace(/[^\x00-\x7F]/g, '');
  let cleaned = ascii
    .replace(/[^A-Za-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (!cleaned) cleaned = String(fallback || 'road').replace(/[^A-Za-z0-9_]/g, '_');
  if (!/^[A-Za-z_]/.test(cleaned)) cleaned = `r_${cleaned}`;
  // (cut to 48: the start kept and a hash of the whole, so long names that
  // differ only at their end stay apart; a plain cut made duplicate object
  // names, which BeamNG resolves by dropping one)
  if (cleaned.length > 48) {
    let h = 2166136261;
    for (let i = 0; i < cleaned.length; i++) { h ^= cleaned.charCodeAt(i); h = Math.imul(h, 16777619); }
    cleaned = `${cleaned.slice(0, 40).replace(/_+$/g, '')}_${(h >>> 0).toString(36).slice(0, 7)}`;
  }
  return cleaned || 'road';
}

/**
 * Point-in-polygon test in geographic coordinates using ray casting.
 */
export function pointInPolygonLatLng(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].lng;
    const yi = ring[i].lat;
    const xj = ring[j].lng;
    const yj = ring[j].lat;
    const intersects = ((yi > point.lat) !== (yj > point.lat)) &&
      (point.lng < ((xj - xi) * (point.lat - yi)) / ((yj - yi) || 1e-12) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
}

/**
 * Point-in-polygon test in world XY coordinates using ray casting.
 */
/** inside(x, y): whether a world point lies inside any of the rings (bounding boxes on a 50 m grid first). */
export function pointInRings(rings) {
  const CELL = 50; const cells = new Map();
  for (const ring of rings) {
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    for (const [x, y] of ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const item = { ring, x0, y0, x1, y1 };
    for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
      const k = `${cx},${cy}`; if (!cells.has(k)) cells.set(k, []); cells.get(k).push(item);
    }
  }
  return (x, y) => (cells.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) || [])
    .some((it) => x >= it.x0 && x <= it.x1 && y >= it.y0 && y <= it.y1 && pointInPolygonWorld(x, y, it.ring));
}

function pointInPolygonWorld(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = ((yi > y) !== (yj > y))
      && (x < (((xj - xi) * (y - yi)) / ((yj - yi) || 1e-9)) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Deterministic string hash (FNV-1a style) used for pseudo-random seeding.
 */
export function hashString(value) {
  let hash = 2166136261;
  const input = String(value);
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Fast deterministic pseudo-random scalar in [0,1) from numeric seed.
 */
export function seededRandom(seed) {
  const x = Math.sin(seed * 12.9898) * 43758.5453123;
  return x - Math.floor(x);
}
