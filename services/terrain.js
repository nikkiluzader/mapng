import { frameBounds, frameLatLngAt, frameUV, vertexLatLng } from './mapFrame.js';
import { gpxzChunkGrid } from './gpxzChunks.js';
import { attachLandCover } from './worldCover.js';
import { attachTreeSpecies, includeTreeSpeciesEarly } from './treeSpecies.js';
import { withMeasuredWidths } from './satRoadWidth.js';
import { withRegionalWidths } from './regionalWidths.js';
import { loadDataImage } from './dataCache.js';
import { backgroundLookup, filterFeaturesByBackground, makeSkipBox, keptBoxes, tileLatLngBox, rawWeightLookup } from './backgroundMask.js';
import { shapeRows, shapeBoxes, shapeOf, hasShape, fillOutsideFootprint } from './batchShape.js';
import { footprintClipper } from './footprintClip.js';
import { fetchOSMData, getLastOSMRequestInfo, getOSMQueryParameters } from "./osm.js";
import { fetchWord, replayingSources, gpxzUsable } from './sourceWording.js';
import { parseRasterOrGridElevationFile, parseTifFile, parseTifFiles, parseGridFiles } from "./tifLoader.js";
import { resolveNoDataValue, NODATA_AUTO, NODATA_FALLBACK } from "./nodataDetect.js";
import { GAP_FILL_STANDARD, GAP_FILL_GPXZ, GAP_FILL_NONE } from "./gapFillSources.js";
import { elevationTryOrder } from "./elevationFallback.js";
import { applyLayerOrder, assignLayerIndices } from "./elevationLayers.js";
export { parseRasterOrGridElevationFile };
// Backward-compatible export; prefer parseElevationFile() in new call sites.
export { parseTifFile };
import { parseLazFile, parseLazFiles } from "./lazLoader.js";
export { parseLazFile };
import { parseAscFiles, placeAscAtCenter } from './ascLoader.js';
import { rasterizeLazOffThread } from "./lazClient.js";
import { generateOSMTexture, generateHybridTexture, generateGameTexture } from "./osmTexture.js";
import * as GeoTIFF from "geotiff";
import {
  resampleHeightAndImageOffThread,
  resampleImageOffThread,
  pictureMemoryError,
} from "./resamplerClient.js";
import { createLocalToWGS84 } from "./geoUtils.js";
import { SURVEY_MOSTLY_MISSING, surveyGapWorthTelling } from './surveyGap.js';
import { fetchKron86GridForBounds, isWithinKron86Coverage } from "./kron86.js";
import { readUsgsWindows, readUsgsImageService } from "./usgsWindow.js";
import { fillSmallSeaPits, hasSmallSeaPit } from "./terrariumPits.js";
import { fetchMapterhornRaw, loadMapterhornTile } from "./mapterhorn.js";
import { isGroundLevelRoad, smoothRoadsInHeightmap } from "./roadSmoother.js";
import { snapRoadsToTerrain } from "./roadSnap.js";
import { measureBenchWidths } from "./benchWidths.js";
import { roundRoadCorners, osmLinesAsDrawn } from "./roadCurves.js";
import { roundPavedAreas, pavedAreasRounded, CHAIN_MAX_DEG } from './areaCurves.js';
import { measureStreetWidths } from "./streetWidths.js";
import { measureKerbWidths, kerbWidthsSummary } from "./kerbWidths.js";
import { fitTwinCarriageways } from "./twinCarriageways.js";
import { decodeTerrariumPixels, blendTerrariumTileSeams, sampleTerrariumHeights, wrapMosaicX } from "./terrariumSampling.js";
import { continuousLngRange } from "./lngRange.js";
import { lowerRaisedWater } from "./waterBanks.js";
import { removeSurfaceObjects } from "./dsmGround.js";
import { fetchGedtmGrid } from "./gedtm.js";
import { fetchCopernicusGrid } from "./copernicus.js";
import { scaleNativeDimsToProcessingMpp } from "./uploadBounds.js";
import { getBaseTextureSize, BASE_TEXTURE_SCALE_MAX_GRID } from "./baseTextureSize.js";

// Constants
const TILE_SIZE = 256;
export const TERRAIN_ZOOM = 15; // Fixed high detail zoom level for Terrain

// The widest the stitched 30 m tile mosaic may be, px a side. A drawing surface has a limit: the desktop app's
// (Skia) refuses one past about 23,170 px ("Create skia surface failed": Generate of a 106 km map at zoom 15 asked
// for 31,700 px, problem report MR-SNPMZ7), and browsers stop at 16,384 or 32,767 depending on the machine.
export const MAX_TERRAIN_MOSAIC_PX = 16384;

/**
 * The zoom the 30 m tiles are read at for an area: 15, or as much lower as keeps the mosaic within
 * MAX_TERRAIN_MOSAIC_PX (a map that wide is coarser than the tiles of the lower zoom anyway: 16,384 px
 * across it is the most any map has).
 */
export function terrainZoomForBounds(bounds, maxPx = MAX_TERRAIN_MOSAIC_PX) {
  for (let z = TERRAIN_ZOOM; z > 0; z--) {
    const nw = project(bounds.north, bounds.west, z); const se = project(bounds.south, bounds.east, z);
    const w = (Math.floor(se.x / TILE_SIZE) - Math.floor(nw.x / TILE_SIZE) + 1) * TILE_SIZE;
    const h = (Math.floor(se.y / TILE_SIZE) - Math.floor(nw.y / TILE_SIZE) + 1) * TILE_SIZE;
    if (Math.abs(w) <= maxPx && h <= maxPx) return z;
  }
  return 1;
}
const SATELLITE_ZOOM = 17; // Higher detail zoom level for Satellite (approx 1.2m/px)
const MIN_SATELLITE_ZOOM = 0;
// Esri World Imagery serves z18/z19 (~0.6/0.3 m) over most built-up areas; a
// 2× base texture (baseTextureSize.js) asks for one zoom more than 1× would.
const MAX_SATELLITE_ZOOM = 19;
export const TILE_API_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium";
const SATELLITE_API_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile";
const USGS_PRODUCT_API = "https://tnmaccess.nationalmap.gov/api/v1/products";
const USGS_DATASET = "Digital Elevation Model (DEM) 1 meter";
const FEET_TO_METERS = 0.3048;
const US_SURVEY_FEET_TO_METERS = 1200 / 3937;

// Helper to normalize longitude to -180 to 180
const normalizeLng = (lng) => {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
};

const unwrapLngNearRef = (lng, refLng) => {
  let out = lng;
  let delta = out - refLng;
  while (delta > 180) {
    out -= 360;
    delta = out - refLng;
  }
  while (delta < -180) {
    out += 360;
    delta = out - refLng;
  }
  return out;
};

/**
 * Compute fetch bounds from the same local metric projection used by resampling.
 * This avoids meters/degree approximation drift, especially at higher latitudes.
 */
// A map's bounds: exactly its size through its centre (services/mapFrame.js: the one definition of where a map's
// pixels are). Until 2026-11 this was the map plus 4 m each side, which the game then drew at the map's own size:
// every level a little small (1.5 % on a 512 m map).
// (turned by `angle` degrees: the box round the turned map, with { angle, frame } for every lookup after: mapFrame.js)
const computeMetricFetchBounds = (normalizedCenter, width, height, angle = 0) => {
  const b = frameBounds(normalizedCenter, width, height, angle);
  return { north: b.north, south: b.south, ...continuousLngRange(b.west, b.east), ...(b.angle ? { angle: b.angle, frame: b.frame } : {}) };
};

/**
 * Determine the scale factor needed to convert raw elevation values to metres.
 * An explicit override (e.g. from the BYOD UI) takes precedence over any unit
 * detected in the file's metadata. Falls back to 1.0 (metres assumed) when
 * neither source yields a usable unit.
 *
 * @param {object} meta     - Parsed file metadata (tifLoader / lazLoader result)
 * @param {string} override - 'auto' | 'meters' | 'feet' | 'us_survey_feet'
 * @returns {{ scale: number, source: 'override'|'metadata'|'default' }}
 */
const resolveElevationUnitScale = (meta, override = 'auto') => {
  const selected = (override || 'auto').toLowerCase();
  if (selected === 'meters') return { scale: 1, source: 'override' };
  if (selected === 'feet') return { scale: FEET_TO_METERS, source: 'override' };
  if (selected === 'us_survey_feet') return { scale: US_SURVEY_FEET_TO_METERS, source: 'override' };

  const detected = String(meta?.verticalUnitDetected || 'unknown').toLowerCase();
  if (detected === 'meters') return { scale: 1, source: 'metadata' };
  if (detected === 'feet') return { scale: FEET_TO_METERS, source: 'metadata' };
  if (detected === 'us_survey_feet') return { scale: US_SURVEY_FEET_TO_METERS, source: 'metadata' };
  return { scale: 1, source: 'default' };
};

/**
 * Scale every valid elevation sample in a Float32Array from its source unit to
 * metres. Modifies the array in-place. NO_DATA_VALUE (-99999) and non-finite
 * values are left untouched so they propagate correctly through hole-filling.
 *
 * @param {Float32Array} heightMap
 * @param {number} scale - multiply factor from resolveElevationUnitScale()
 */
/**
 * Holes in a file fitted to the map without a location: each takes the
 * nearest height, ring by ring outwards, till none is left. (No real terrain
 * can stand in: where the file belongs is not known.) A file of nothing but
 * no-data becomes flat ground at 0.
 */
export const fillFittedNoData = (heightMap, width, height) => {
  let holes = 0;
  for (let i = 0; i < heightMap.length; i++) if (heightMap[i] === NO_DATA_VALUE || !Number.isFinite(heightMap[i])) { heightMap[i] = NO_DATA_VALUE; holes++; }
  if (!holes) return 0;
  if (holes === heightMap.length) { heightMap.fill(0); return holes; }
  const total = holes;
  // (start from the heights that touch a hole, not every height in the file)
  let frontier = [];
  for (let i = 0; i < heightMap.length; i++) {
    if (heightMap[i] === NO_DATA_VALUE) continue;
    const x = i % width;
    if ((x > 0 && heightMap[i - 1] === NO_DATA_VALUE) || (x < width - 1 && heightMap[i + 1] === NO_DATA_VALUE)
      || (i >= width && heightMap[i - width] === NO_DATA_VALUE) || (i + width < heightMap.length && heightMap[i + width] === NO_DATA_VALUE)) frontier.push(i);
  }
  while (holes > 0 && frontier.length) {
    const next = [];
    for (const i of frontier) {
      const x = i % width; const y = (i - x) / width;
      const v = heightMap[i];
      if (x > 0 && heightMap[i - 1] === NO_DATA_VALUE) { heightMap[i - 1] = v; next.push(i - 1); holes--; }
      if (x < width - 1 && heightMap[i + 1] === NO_DATA_VALUE) { heightMap[i + 1] = v; next.push(i + 1); holes--; }
      if (y > 0 && heightMap[i - width] === NO_DATA_VALUE) { heightMap[i - width] = v; next.push(i - width); holes--; }
      if (y < height - 1 && heightMap[i + width] === NO_DATA_VALUE) { heightMap[i + width] = v; next.push(i + width); holes--; }
    }
    frontier = next;
  }
  return total;
};

const convertHeightMapToMeters = (heightMap, scale) => {
  if (!heightMap || !Number.isFinite(scale) || Math.abs(scale - 1) < 1e-9) return;
  for (let i = 0; i < heightMap.length; i++) {
    const v = heightMap[i];
    if (Number.isFinite(v) && v !== NO_DATA_VALUE) {
      heightMap[i] = v * scale;
    }
  }
};

// Global 30 m terrain carries SRTM-style speckle and per-tile resampling
// texture at a scale finer than the data's real resolution. A light blur
// (Gaussian σ ≈ 5 m, as two box passes) removes it while keeping ridges and
// gullies; past ~7 m/px the grid itself is coarser than that, so no blur.
// Returns the box radius in pixels, or false.
const GLOBAL_TERRAIN_SMOOTH_SIGMA_METERS = 5;
const globalTerrainSmoothRadius = (metersPerPixel) => {
  const sigmaPx = GLOBAL_TERRAIN_SMOOTH_SIGMA_METERS / Math.max(1e-6, Number(metersPerPixel) || 1);
  // Two passes of a (2r+1) box have variance 2·((2r+1)² − 1)/12.
  const r = Math.round((Math.sqrt(6 * sigmaPx * sigmaPx + 1) - 1) / 2);
  return r >= 1 ? r : false;
};

// Raw terrain (advanced mode): the user wants their elevation exactly as
// pulled. Generation then skips every step that reshapes it: the height blur,
// snapping roads sideways onto the terrain and smoothing/levelling roads into
// it. No-data holes are still filled (a level can't have holes). Road corners
// are still rounded: that shapes only the road lines (the DecalRoad curves),
// never the terrain. The export's own structures (bridges, tunnels) still
// grade the terrain as usual.
// Streets lined by buildings take the width between their walls (OSM rarely
// tags one: a class default made Tokyo's 4 m lanes 8 m wide), before anything
// draws or levels them, so the game texture, the preview and the export agree.
// (then a divided road's carriageways fitted side by side: twinCarriageways.js)
// Roads, railways and paths rounded at their corners (roadCurves.js), unless Map data > Keep map lines as drawn.
const roundLines = (osmFeatures) => {
  if (osmLinesAsDrawn()) {
    console.log('[Line curves] Kept as drawn (Map data > Keep map lines as drawn): no road, railway or path corner rounded.');
    return osmFeatures;
  }
  const { features, stats } = roundRoadCorners(osmFeatures);
  const b = stats.byFamily || {};
  const part = (k, name) => { const f = b[k] || { lines: 0, vertices: 0, kept: 0 }; return `${name}: ${f.vertices} corner(s) rounded on ${f.lines} line(s) (${f.kept} of them shared with another line, kept in place, the line bending through)`; };
  console.log(`[Line curves] ${part('road', 'roads')}; ${part('rail', 'railways')}; ${part('path', 'paths')}; ${part('water', 'waterways')}; ${stats.roundedJoins} bend(s) rounded across two ways' meeting; ${stats.carriedNodes || 0} line end(s) carried with a node onto the curve of the line passing through; ${stats.streetTracks} street track(s) given their road's curve. Steps, corridors, areas, dams and power lines left as drawn.`);
  return features;
};
// (widths: between the mapped kerbs first, kerbWidths.js; then between the buildings, streetWidths.js)
// Paved areas' outlines rounded (areaCurves.js) when Map data > Round paved area outlines is on (off by default).
const roundPaved = (osmFeatures) => {
  if (!pavedAreasRounded()) {
    console.log('[Area curves] Paved area outlines kept as drawn (Map data > Round paved area outlines is off).');
    return osmFeatures;
  }
  const { features, stats } = roundPavedAreas(osmFeatures);
  console.log(`[Area curves] Paved area outlines: ${stats.considered} paved area(s) looked at, ${stats.areas} rounded at ${stats.corners} corner(s), ${stats.neighbours} neighbouring area(s) (grass, land use) rounded with them; ${stats.kept} curve corner(s) kept as drawn (on a building, a path or road joining, or where shared edges part). Corners sharper than ${CHAIN_MAX_DEG} degrees always stay.`);
  return features;
};
const shapeRoads = (osmFeatures) => {
  const kerbs = measureKerbWidths(roundPaved(roundLines(osmFeatures)));
  console.log(kerbWidthsSummary(kerbs));
  const streets = measureStreetWidths(kerbs.features);
  const capped = streets.measured.filter((m) => m.capped).length;
  console.log(`[Street widths] ${streets.measured.length} road(s) of no tagged width measured between the buildings along them: ${streets.measured.length - capped} walled both sides (the width between the walls), ${capped} capped to fit between their closest walls; ${streets.tightened || 0} of them capped to clear a wall standing inside the built-up road width on one side (a house at the edge of a village street; a cap only narrows, and changes nothing where the road is drawn narrower already). Roads with a width or lane count in OSM, and roads with no building near, keep theirs.`);
  return fitTwinCarriageways(streets.features).features;
};

const decodeTerrariumHeight = (r, g, b) => {
  const h = r * 256 + g + b / 256 - 32768;
  // Tolerance, not an exact sentinel match: AWS resamples the Terrarium tiles
  // server-side, so coastline pixels arrive already blended between land values
  // and -32768, giving -8000..-30000 m along shores (the blended ones above this
  // tolerance are repaired by repairTerrariumBlendedTiles below).
  return h <= -32760 ? NO_DATA_VALUE : h;
};

/**
 * Repair Terrarium tiles that arrived as solid no-data.
 *
 * AWS's global tile pyramid has holes at high zoom: around the prime meridian
 * off Altea (ES) every z14 and z15 tile in columns x 16382–16385 is a 270-byte
 * black PNG that decodes to −32768, while the same ground has real samples from
 * z13 down. Nothing downstream can tell that apart from genuine sea-floor
 * no-data, so the band ends up flattened to the tile baseline and reads as a
 * chunk of terrain (or backdrop) cut away.
 *
 * Called once on an assembled mosaic canvas: each fully-blank tile is redrawn
 * from the nearest ancestor tile that carries data, nearest-neighbour so the
 * RGB height encoding survives the upscale.
 *
 * @returns {Promise<{repaired: number, blank: number}>}
 */
export const repairTerrariumNoDataTiles = async ({
  ctx,
  zoom,
  minTileX,
  minTileY,
  tileCountX,
  tileCountY,
  signal,
  onProgress,
  maxZoomOut = 6,
  concurrency = 8,
}) => {
  if (!ctx || tileCountX < 1 || tileCountY < 1) return { repaired: 0, blank: 0 };

  // A tile is blank when no sampled pixel decodes to a real height. Sampling
  // every 8th pixel still catches a single valid pixel in any 8×8 block, and
  // placeholder tiles are uniformly black anyway. Read one tile-row at a time:
  // canvas readbacks are the expensive part, and a full-mosaic one would double
  // peak memory right before the caller reads the whole canvas itself.
  const rowWidth = tileCountX * TILE_SIZE;
  const blanks = [];
  for (let ty = 0; ty < tileCountY; ty++) {
    const { data } = ctx.getImageData(0, ty * TILE_SIZE, rowWidth, TILE_SIZE);
    for (let tx = 0; tx < tileCountX; tx++) {
      const originX = tx * TILE_SIZE;
      let blank = true;
      for (let y = 0; y < TILE_SIZE && blank; y += 8) {
        for (let x = 0; x < TILE_SIZE; x += 8) {
          const i = (y * rowWidth + originX + x) * 4;
          if (decodeTerrariumHeight(data[i], data[i + 1], data[i + 2]) !== NO_DATA_VALUE) { blank = false; break; }
        }
      }
      if (blank) blanks.push({ tx: minTileX + tx, ty: minTileY + ty, drawX: originX, drawY: ty * TILE_SIZE });
    }
  }
  if (blanks.length === 0) return { repaired: 0, blank: 0 };

  onProgress?.(`Refilling ${blanks.length} empty elevation tile(s) from lower zoom...`);

  // Ancestors are shared by neighbouring blanks — fetch each one once.
  const ancestorCache = new Map();
  const loadAncestor = (z, x, y) => {
    const key = `${z}/${x}/${y}`;
    if (!ancestorCache.has(key)) {
      const numTiles = 2 ** z;
      const wrappedX = ((x % numTiles) + numTiles) % numTiles;
      ancestorCache.set(key, loadTerrariumTile(`${TILE_API_URL}/${z}/${wrappedX}/${y}.png`, signal).catch(() => null));
    }
    return ancestorCache.get(key);
  };

  // Scratch canvas to test an ancestor's sub-rect before committing it.
  const probe = document.createElement('canvas');
  probe.width = TILE_SIZE;
  probe.height = TILE_SIZE;
  const probeCtx = probe.getContext('2d', { willReadFrequently: true });

  const previousSmoothing = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = false;   // averaging Terrarium RGB invents heights
  if (probeCtx) probeCtx.imageSmoothingEnabled = false;

  let repaired = 0;
  await pMap(blanks, async ({ tx, ty, drawX, drawY }) => {
    for (let step = 1; step <= maxZoomOut && zoom - step >= 0; step++) {
      signal?.throwIfAborted();
      const img = await loadAncestor(zoom - step, tx >> step, ty >> step);
      if (!img) continue;

      // The slice of the ancestor covering this tile, blown back up to full size.
      const span = TILE_SIZE >> step;
      if (span < 1) break;
      const srcX = (tx & ((1 << step) - 1)) * span;
      const srcY = (ty & ((1 << step) - 1)) * span;

      if (probeCtx) {
        probeCtx.clearRect(0, 0, TILE_SIZE, TILE_SIZE);
        probeCtx.drawImage(img, srcX, srcY, span, span, 0, 0, TILE_SIZE, TILE_SIZE);
        const { data } = probeCtx.getImageData(0, 0, TILE_SIZE, TILE_SIZE);
        let hasData = false;
        for (let i = 0; i < data.length && !hasData; i += 4 * 8) {
          if (decodeTerrariumHeight(data[i], data[i + 1], data[i + 2]) !== NO_DATA_VALUE) hasData = true;
        }
        if (!hasData) continue;
      }

      ctx.drawImage(img, srcX, srcY, span, span, drawX, drawY, TILE_SIZE, TILE_SIZE);
      repaired++;
      return;
    }
  }, concurrency, signal);

  ctx.imageSmoothingEnabled = previousSmoothing;
  probe.width = 0;
  probe.height = 0;

  console.info(`[Terrarium] Repaired ${repaired}/${blanks.length} empty z${zoom} elevation tile(s) from lower-zoom data.`);
  return { repaired, blank: blanks.length };
};

// ── Blended no-data repair ───────────────────────────────────────────────────
//
// AWS blends its -32768 no-data into real heights when it resamples some
// tiles, so pixels arrive part-way between the two: -24,764 m around Malpelo
// Island at z15, -2,892 m in Hong Kong's harbour (a user report, 2026-09-30:
// a "corrupted" island and water glitches). decodeTerrariumHeight only catches
// the fully-blank end (<= -32760). Blending can only drag a value DOWN, and the
// same place at a lower zoom is usually intact, so a pixel far below its
// lower-zoom ancestor is replaced by the ancestor's (bilinear) height.

// Deeper than any real sea floor (Challenger Deep is about -10,994 m).
export const TERRARIUM_IMPLAUSIBLE_DEPTH_M = -11100;
// A below-sea-level pixel this far under its 5x5 neighbourhood median is suspect.
const BLEND_LOCAL_DROP_M = 150;
// Replace a pixel when it sits this far below the ancestor reference.
const blendThreshold = (ref) => Math.max(80, 0.2 * Math.abs(ref));

export const encodeTerrariumHeight = (h, out = [0, 0, 0], offset = 0) => {
  const v = Math.max(0, Math.min(65535.996, h + 32768));
  const r = Math.floor(v / 256);
  const g = Math.floor(v - r * 256);
  const b = Math.min(255, Math.round((v - r * 256 - g) * 256));
  out[offset] = r; out[offset + 1] = g; out[offset + 2] = b;
  return out;
};

// 5x5: blended pixels come as clusters and thin seam lines (often along tile
// edges), which a 3x3 window misses; the window is clipped at the tile edge
// rather than skipping edge pixels.
const PIT_RADIUS = 2;
const isLocalPit = (heights, size, x, y) => {
  const h = heights[y * size + x];
  const nb = [];
  for (let j = -PIT_RADIUS; j <= PIT_RADIUS; j++) {
    const yy = y + j;
    if (yy < 0 || yy >= size) continue;
    for (let i = -PIT_RADIUS; i <= PIT_RADIUS; i++) {
      const xx = x + i;
      if ((!i && !j) || xx < 0 || xx >= size) continue;
      const v = heights[yy * size + xx];
      if (v !== NO_DATA_VALUE) nb.push(v);
    }
  }
  if (nb.length < 5) return false;
  nb.sort((a, b) => a - b);
  return nb[nb.length >> 1] - h > BLEND_LOCAL_DROP_M;
};

const hasImplausibleDepth = (heights) => heights.some((h) => h !== NO_DATA_VALUE && h < TERRARIUM_IMPLAUSIBLE_DEPTH_M);

/** Whether a tile's heights (Float32Array, NO_DATA_VALUE for gaps) show blending. */
export const detectBlendedTerrarium = (heights, size = TILE_SIZE) => {
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const h = heights[y * size + x];
      if (h === NO_DATA_VALUE || h >= 0) continue;
      if (h < TERRARIUM_IMPLAUSIBLE_DEPTH_M || isLocalPit(heights, size, x, y)) return true;
    }
  }
  return false;
};

/**
 * Replace blended pixels of `heights` (in place) with `reference` (same grid:
 * the ancestor, bilinear-upsampled). Returns the number replaced.
 *
 * A tile with impossible depths is a damaged blob (Malpelo): every pixel far
 * below the reference goes. Otherwise only isolated pits are replaced, so a
 * real steep sea floor (Kona's) keeps its detail.
 */
export const patchBlendedHeights = (heights, reference, size = TILE_SIZE) => {
  const blob = hasImplausibleDepth(heights);
  const replace = [];
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i];
    const ref = reference[i];
    if (h === NO_DATA_VALUE || h >= 0 || ref === NO_DATA_VALUE || !Number.isFinite(ref)) continue;
    if (ref < TERRARIUM_IMPLAUSIBLE_DEPTH_M) continue;
    if (ref - h <= blendThreshold(ref) && h >= TERRARIUM_IMPLAUSIBLE_DEPTH_M) continue;
    if (blob || h < TERRARIUM_IMPLAUSIBLE_DEPTH_M || isLocalPit(heights, size, i % size, Math.floor(i / size))) replace.push(i);
  }
  // decide every pixel against the original heights, then write
  for (const i of replace) heights[i] = reference[i];
  return replace.length;
};

// (small round pits in the sea beside a coast: services/terrariumPits.js)
export { fillSmallSeaPits, hasSmallSeaPit };

/**
 * The one height of a tile that holds nothing else (gaps aside), or null.
 * AWS serves such placeholder tiles where its z15 source is missing (seen
 * along the date line: a hillside came out as 1 km steps, the coast beside it
 * as flat sea). Land is never perfectly level over a tile; open sea can be.
 */
export const flatTerrariumHeight = (heights) => {
  let first = null;
  for (const h of heights) {
    if (h === NO_DATA_VALUE) continue;
    if (first === null) first = h;
    else if (h !== first) return null;
  }
  return first;
};

/**
 * Whether a flat tile (one height, `flat`) is a placeholder, judged by its
 * ancestor upsampled over the same square (`reference`): it is when a fifth
 * of that square differs by more than 10 m. Real flat water passes: a lake
 * (Geneva's z15 tiles are one height, 371 m) matches its ancestor; flat sea
 * only counts land rising out of it, so its sea floor is never swapped in.
 */
const FLAT_TILE_DIFF_M = 10;
const FLAT_REPAIR_MAX_ZOOM = 12;
const FLAT_REPAIR_MIN_ZOOM = 6;
const FLAT_REPAIR_HEIGHT_TOLERANCE_M = 250;
const FLAT_TILE_DIFF_SHARE = 0.2;
export const isFlatTerrariumPlaceholder = (flat, reference) => {
  let differs = 0;
  let valid = 0;
  for (const h of reference) {
    if (h === NO_DATA_VALUE || !Number.isFinite(h)) continue;
    valid++;
    if (flat > 0 ? Math.abs(h - flat) > FLAT_TILE_DIFF_M : h - flat > FLAT_TILE_DIFF_M) differs++;
  }
  return valid > 0 && differs / valid >= FLAT_TILE_DIFF_SHARE;
};

/**
 * Blend two neighbouring tiles across their shared edge (a left of b when
 * `horizontal`, else above it): the `half` pixels each side of the edge go
 * linearly from a's value `half` in from the edge to b's.
 */
export const blendTileEdge = (a, b, horizontal, half, size = TILE_SIZE) => {
  const h = Math.min(Math.floor(half), size / 2 - 1);
  if (h < 1) return;
  for (let line = 0; line < size; line++) {
    const at = (tile, k) => (horizontal ? tile[line * size + k] : tile[k * size + line]);
    const put = (tile, k, v) => { if (horizontal) tile[line * size + k] = v; else tile[k * size + line] = v; };
    const from = at(a, size - 1 - h);
    const to = at(b, h);
    if (from === NO_DATA_VALUE || to === NO_DATA_VALUE) continue;
    for (let k = 1; k <= 2 * h; k++) {
      const v = from + ((to - from) * k) / (2 * h + 1);
      if (k <= h) put(a, size - 1 - h + k, v); else put(b, k - h - 1, v);
    }
  }
};

/** Bilinear upsample of an ancestor sub-square (span x span of a 256 tile) to TILE_SIZE. */
const upsampleAncestor = (ancestorHeights, srcX, srcY, span) => {
  const out = new Float32Array(TILE_SIZE * TILE_SIZE);
  const at = (x, y) => ancestorHeights[Math.min(TILE_SIZE - 1, Math.max(0, y)) * TILE_SIZE + Math.min(TILE_SIZE - 1, Math.max(0, x))];
  for (let y = 0; y < TILE_SIZE; y++) {
    const fy = srcY + ((y + 0.5) * span) / TILE_SIZE - 0.5;
    const y0 = Math.floor(fy); const ty = fy - y0;
    for (let x = 0; x < TILE_SIZE; x++) {
      const fx = srcX + ((x + 0.5) * span) / TILE_SIZE - 0.5;
      const x0 = Math.floor(fx); const tx = fx - x0;
      const c = [at(x0, y0), at(x0 + 1, y0), at(x0, y0 + 1), at(x0 + 1, y0 + 1)];
      if (c.some((v) => v === NO_DATA_VALUE)) {
        out[y * TILE_SIZE + x] = c[(tx < 0.5 ? 0 : 1) + (ty < 0.5 ? 0 : 2)];
      } else {
        out[y * TILE_SIZE + x] = (c[0] * (1 - tx) + c[1] * tx) * (1 - ty) + (c[2] * (1 - tx) + c[3] * tx) * ty;
      }
    }
  }
  return out;
};

const decodeTile = (data, stride, originX, originY) => {
  const heights = new Float32Array(TILE_SIZE * TILE_SIZE);
  for (let y = 0; y < TILE_SIZE; y++) {
    for (let x = 0; x < TILE_SIZE; x++) {
      const i = ((originY + y) * stride + originX + x) * 4;
      heights[y * TILE_SIZE + x] = decodeTerrariumHeight(data[i], data[i + 1], data[i + 2]);
    }
  }
  return heights;
};

/**
 * Repair Terrarium tiles whose pixels arrived blended with no-data (see the
 * section comment). Runs on the assembled mosaic canvas, after
 * repairTerrariumNoDataTiles; only suspicious tiles fetch an ancestor.
 *
 * @returns {Promise<{tiles: number, pixels: number}>}
 */
export const repairTerrariumBlendedTiles = async ({
  ctx,
  zoom,
  minTileX,
  minTileY,
  tileCountX,
  tileCountY,
  signal,
  onProgress,
  ancestorSteps = [3, 4, 5],
  concurrency = 8,
}) => {
  if (!ctx || tileCountX < 1 || tileCountY < 1) return { tiles: 0, pixels: 0 };
  const rowWidth = tileCountX * TILE_SIZE;
  const suspects = [];
  for (let ty = 0; ty < tileCountY; ty++) {
    const { data } = ctx.getImageData(0, ty * TILE_SIZE, rowWidth, TILE_SIZE);
    for (let tx = 0; tx < tileCountX; tx++) {
      const heights = decodeTile(data, rowWidth, tx * TILE_SIZE, 0);
      const flat = flatTerrariumHeight(heights) !== null;
      if (flat || detectBlendedTerrarium(heights) || hasSmallSeaPit(heights)) {
        suspects.push({ tx: minTileX + tx, ty: minTileY + ty, drawX: tx * TILE_SIZE, drawY: ty * TILE_SIZE, heights, flat });
      }
    }
  }
  if (suspects.length === 0) return { tiles: 0, pixels: 0 };
  onProgress?.(`Repairing ${suspects.length} elevation tile(s) with corrupted sea-floor values...`);

  const ancestorCache = new Map();
  const loadAncestorHeights = (z, x, y) => {
    const key = `${z}/${x}/${y}`;
    if (!ancestorCache.has(key)) {
      const numTiles = 2 ** z;
      const wrappedX = ((x % numTiles) + numTiles) % numTiles;
      ancestorCache.set(key, loadTerrariumTile(`${TILE_API_URL}/${z}/${wrappedX}/${y}.png`, signal)
        .then((img) => {
          const c = document.createElement('canvas');
          c.width = TILE_SIZE; c.height = TILE_SIZE;
          const cx = c.getContext('2d', { willReadFrequently: true });
          cx.imageSmoothingEnabled = false;
          cx.drawImage(img, 0, 0);
          const heights = decodeTile(cx.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data, TILE_SIZE, 0, 0);
          c.width = 0; c.height = 0;
          return heights;
        })
        .catch(() => null));
    }
    return ancestorCache.get(key);
  };

  let tiles = 0;
  let pixels = 0;
  const writeTile = (drawX, drawY, heights) => {
    const img = ctx.getImageData(drawX, drawY, TILE_SIZE, TILE_SIZE);
    for (let i = 0; i < heights.length; i++) {
      if (heights[i] === NO_DATA_VALUE) continue;
      encodeTerrariumHeight(heights[i], img.data, i * 4);
    }
    ctx.putImageData(img, drawX, drawY);
  };

  // Placeholder tiles (one flat height): refilled whole from the most detailed
  // zoom at or below FLAT_REPAIR_MAX_ZOOM that holds real data there, one zoom
  // shared by them all so neighbours meet without a step. Along the date line
  // AWS is flat or wrong (ocean depths on land) at z10-z15 on one side or the
  // other; a zoom counts when its square is not flat itself and, for a flat
  // tile above sea level, lies near that height (the placeholder still carries
  // the area's rough height).
  const flatSuspects = suspects.filter((t) => t.flat);
  if (flatSuspects.length) {
    const top = Math.min(FLAT_REPAIR_MAX_ZOOM, zoom - 1);
    await pMap(flatSuspects, async (t) => {
      const value = flatTerrariumHeight(t.heights);
      t.options = new Map();
      for (let z = top; z >= FLAT_REPAIR_MIN_ZOOM; z--) {
        signal?.throwIfAborted();
        const step = zoom - z;
        const ancestor = await loadAncestorHeights(z, t.tx >> step, t.ty >> step);
        if (!ancestor) continue;
        const span = TILE_SIZE / 2 ** step;
        const reference = upsampleAncestor(ancestor, (t.tx % 2 ** step) * span, (t.ty % 2 ** step) * span, span);
        if (flatTerrariumHeight(reference) !== null) continue;
        if (value > 0) {
          let sum = 0; let n = 0;
          for (const h of reference) if (h !== NO_DATA_VALUE && Number.isFinite(h)) { sum += h; n++; }
          if (!n || Math.abs(sum / n - value) > FLAT_REPAIR_HEIGHT_TOLERANCE_M) continue;
        }
        // real flat water (a lake, open sea) agrees with its ancestor: left alone
        if (!isFlatTerrariumPlaceholder(value, reference)) { t.options.clear(); return; }
        t.options.set(z, reference);
      }
    }, concurrency, signal);
    const repairable = flatSuspects.filter((t) => t.options.size);
    const shared = [...new Set(repairable.flatMap((t) => [...t.options.keys()]))]
      .sort((a, b) => b - a)
      .find((z) => repairable.every((t) => t.options.has(z)));
    for (const t of repairable) {
      t.z = shared ?? Math.max(...t.options.keys());
      const reference = t.options.get(t.z);
      t.changed = 0;
      for (let i = 0; i < t.heights.length; i++) {
        if (reference[i] === NO_DATA_VALUE || !Number.isFinite(reference[i])) continue;
        t.heights[i] = reference[i];
        t.changed++;
      }
    }
    // The upsample stops at each tile's edge (half an ancestor pixel held
    // flat, then a step): neighbours filled from the same zoom are blended
    // across their shared edge, as one continuous upsample would be.
    const byTile = new Map(repairable.map((t) => [`${t.tx},${t.ty}`, t]));
    for (const a of repairable) {
      const half = Math.max(1, 2 ** (zoom - a.z) / 2);
      for (const [dx, dy] of [[1, 0], [0, 1]]) {
        const b = byTile.get(`${a.tx + dx},${a.ty + dy}`);
        if (!b || b.z !== a.z) continue;
        blendTileEdge(a.heights, b.heights, dx === 1, half);
      }
    }
    for (const t of repairable) {
      writeTile(t.drawX, t.drawY, t.heights);
      tiles++;
      pixels += t.changed;
    }
    if (repairable.length) console.info(`[Terrarium] Refilled ${repairable.length} placeholder z${zoom} tile(s) from z${shared ?? 'mixed'}.`);
  }

  await pMap(suspects.filter((t) => !t.flat), async ({ tx, ty, drawX, drawY, heights }) => {
    // Judge the ancestor per pixel (patchBlendedHeights skips implausible
    // reference values): its real coastal cliffs would fail a whole-tile
    // blend test. Go coarser only while impossible depths remain.
    let patched = 0;
    // (a tile here only for its small pits needs no other zoom)
    for (const step of detectBlendedTerrarium(heights) ? ancestorSteps : []) {
      signal?.throwIfAborted();
      if (zoom - step < 0) break;
      const ancestor = await loadAncestorHeights(zoom - step, tx >> step, ty >> step);
      if (!ancestor) continue;
      const span = TILE_SIZE >> step;
      const reference = upsampleAncestor(ancestor, (tx & ((1 << step) - 1)) * span, (ty & ((1 << step) - 1)) * span, span);
      patched += patchBlendedHeights(heights, reference);
      if (!hasImplausibleDepth(heights)) break;
    }
    // (the small pits beside a coast: from the ground around them, no other zoom is better there)
    patched += fillSmallSeaPits(heights);
    if (patched > 0) {
      const img = ctx.getImageData(drawX, drawY, TILE_SIZE, TILE_SIZE);
      for (let i = 0; i < heights.length; i++) {
        if (heights[i] === NO_DATA_VALUE) continue;
        encodeTerrariumHeight(heights[i], img.data, i * 4);
      }
      ctx.putImageData(img, drawX, drawY);
      tiles++;
      pixels += patched;
    }
  }, concurrency, signal);

  console.info(`[Terrarium] Repaired ${pixels} blended pixel(s) in ${tiles}/${suspects.length} z${zoom} elevation tile(s) from lower-zoom data.`);
  return { tiles, pixels };
};

const getSatelliteZoomForProcessingMpp = (processingMetersPerPixel = 1, textureScale = 1) => {
  const mpp = Number(processingMetersPerPixel);
  const normalizedMpp = Number.isFinite(mpp) && mpp > 0 ? mpp : 1;
  const reduction = normalizedMpp > 1 ? Math.floor(normalizedMpp / 4) : 0;
  const extra = textureScale > 1 ? Math.round(Math.log2(textureScale)) : 0;
  return Math.min(MAX_SATELLITE_ZOOM, Math.max(MIN_SATELLITE_ZOOM, SATELLITE_ZOOM - reduction + extra));
};

/**
 * Satellite zoom and texture size for a grid: the texture is
 * getBaseTextureSize(grid) pixels (2× up to 4096 grids), and the zoom is the
 * coarsest that still carries that much detail.
 */
const pickSatelliteTexture = (fetchBounds, processingMetersPerPixel, gridSize, tall = false) => {
  const texturePx = getBaseTextureSize(gridSize);
  const zoom = clampSatelliteZoomForOutput(
    fetchBounds,
    getSatelliteZoomForProcessingMpp(processingMetersPerPixel, texturePx / Math.max(1, gridSize)),
    texturePx,
    tall,
  );
  return { zoom, texturePx };
};

// blankTile=false makes Esri answer 404 where it has no imagery at a zoom,
// instead of a grey "Map data not yet available" tile that used to end up in
// textures. The tile is then cut from the nearest ancestor that has imagery.
const SATELLITE_ANCESTOR_LEVELS = 4;

/**
 * RGBA pixels (256×256) for satellite tile z/tx/ty, or null when neither it nor
 * any of its SATELLITE_ANCESTOR_LEVELS ancestors loads. `ctx` is a 256×256
 * scratch context; drawing and reading it happen in one synchronous step, so
 * concurrent callers sharing it never interleave. `ancestorCache` (a Map)
 * shares ancestor downloads between sibling tiles of one mosaic.
 */
const loadSatelliteTilePixels = async (ctx, z, tx, ty, signal, ancestorCache, firstStep = 0) => {
  for (let step = Math.min(firstStep, z); step <= SATELLITE_ANCESTOR_LEVELS && z - step >= 0; step++) {
    const az = z - step;
    const n = 2 ** az;
    const ax = Math.floor(tx / 2 ** step);
    const ay = Math.floor(ty / 2 ** step);
    const url = `${SATELLITE_API_URL}/${az}/${ay}/${((ax % n) + n) % n}?blankTile=false`;
    let img;
    if (step === 0) {
      img = await loadImage(url, signal);
    } else {
      if (!ancestorCache.has(url)) ancestorCache.set(url, loadImage(url, signal));
      img = await ancestorCache.get(url);
    }
    if (!img) continue;
    const span = TILE_SIZE / 2 ** step;
    const sx = (tx - ax * 2 ** step) * span;
    const sy = (ty - ay * 2 ** step) * span;
    ctx.clearRect(0, 0, TILE_SIZE, TILE_SIZE);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, sx, sy, span, span, 0, 0, TILE_SIZE, TILE_SIZE);
    return ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data;
  }
  return null;
};

// Downstream consumers cap satellite-derived textures at 8192px (see
// SAT_SOURCE_MAX_SIZE in resamplerClient.js and the OSM/hybrid texture
// generators), so mosaic imagery finer than that cap can resolve is pure
// overhead. Keep this in sync with resamplerClient.js.
const SAT_TEXTURE_MAX_SIZE = 8192;

/**
 * Reduce `requestedZoom` until the satellite mosaic carries no more ground
 * resolution than the downstream texture cap can express. Each zoom step
 * quarters mosaic memory and tile downloads: a 0.84 m/px 16k export only ever
 * shows ~1.68 m/px of imagery (8192px over ~13.8 km), so z16 (~1.45 m/px at
 * 52°N) replaces z17's 75×75-tile / ~1.4 GB mosaic with 38×38 tiles at
 * ~370 MB — identical output quality. Never raises the zoom.
 */
const clampSatelliteZoomForOutput = (fetchBounds, requestedZoom, outputPx, tall = false) => {
  const outPx = Math.min(Number(outputPx) || SAT_TEXTURE_MAX_SIZE, SAT_TEXTURE_MAX_SIZE);
  const latRad = ((fetchBounds.north + fetchBounds.south) / 2) * Math.PI / 180;
  // (the texture's long side spans the grid's long side: north-south on a tall grid)
  // (a turned map: its own width, the picture is resampled along its axes)
  const widthMeters = fetchBounds.angle && fetchBounds.frame
    ? (tall ? fetchBounds.frame.hM : fetchBounds.frame.wM)
    : tall
      ? Math.abs(fetchBounds.north - fetchBounds.south) * 111320
      : Math.abs(fetchBounds.east - fetchBounds.west) * 111320 * Math.cos(latRad);
  if (!(widthMeters > 0) || !(outPx > 0)) return requestedZoom;
  const neededMpp = widthMeters / outPx;
  // Web-mercator ground resolution at zoom z: 156543.03392 · cos(lat) / 2^z.
  let z = requestedZoom;
  while (z > MIN_SATELLITE_ZOOM && (156543.03392 * Math.cos(latRad)) / 2 ** (z - 1) <= neededMpp) {
    z--;
  }
  if (z !== requestedZoom) {
    console.log(`[Sat Mosaic] zoom clamped ${requestedZoom} → ${z} (a ${outPx}px texture over ${Math.round(widthMeters)} m needs only ${neededMpp.toFixed(2)} m/px)`);
  }
  return z;
};

/**
 * Fetch a satellite tile mosaic for `fetchBounds` into a CPU-side RGBA buffer.
 *
 * Chromium cannot reliably back a mosaic-sized canvas at fine processing
 * resolutions (e.g. 0.84 m/px over ~14 km → 75×75 z17 tiles = 19200² px):
 * past ~2^28 total pixels — or earlier under GPU memory pressure — drawImage
 * silently no-ops and getImageData returns transparent black, which turned
 * BYOD satellite/hybrid textures black at 16k. Stitching each tile through a
 * single 256×256 scratch canvas into a plain Uint8ClampedArray avoids canvas
 * size limits entirely (fetchTerrainData already works this way).
 *
 * Returns { satDataImg: {data,width,height}, satMinTileX, satMinTileY, tileCount }.
 */
const fetchSatelliteMosaic = async (
  fetchBounds,
  satelliteZoom,
  signal,
  onTileProgress = null,
  globalTileConcurrency = 20,
) => {
  const satNw = project(fetchBounds.north, fetchBounds.west, satelliteZoom);
  const satSe = project(fetchBounds.south, fetchBounds.east, satelliteZoom);
  const satMinTileX = Math.floor(satNw.x / TILE_SIZE);
  const satMinTileY = Math.floor(satNw.y / TILE_SIZE);
  const satMaxTileX = Math.floor(satSe.x / TILE_SIZE);
  const satMaxTileY = Math.floor(satSe.y / TILE_SIZE);
  const satCanvasWidth = (satMaxTileX - satMinTileX + 1) * TILE_SIZE;
  const satCanvasHeight = (satMaxTileY - satMinTileY + 1) * TILE_SIZE;

  const satBuffer = new Uint8ClampedArray(satCanvasWidth * satCanvasHeight * 4);
  // Default to opaque black so any gap (missed tile) reads as opaque rather
  // than transparent (little-endian RGBA: 0,0,0,255).
  new Uint32Array(satBuffer.buffer).fill(0xFF000000);

  // Reuse a single 256×256 scratch canvas to extract each tile's pixels.
  // JS is single-threaded so concurrent pMap callbacks never actually overlap;
  // clearing+drawing+reading is always atomic within one event-loop turn.
  const tempSatCanvas = document.createElement('canvas');
  tempSatCanvas.width = TILE_SIZE;
  tempSatCanvas.height = TILE_SIZE;
  const tempSatCtx = tempSatCanvas.getContext('2d', { willReadFrequently: true });
  if (!tempSatCtx) throw new Error('Failed to create satellite scratch canvas context');

  const satRequests = [];
  for (let tx = satMinTileX; tx <= satMaxTileX; tx++)
    for (let ty = satMinTileY; ty <= satMaxTileY; ty++)
      satRequests.push({ tx, ty });

  let completed = 0;
  const ancestorCache = new Map();
  await pMap(satRequests, async ({ tx, ty }) => {
    completed++;
    if (completed % 10 === 0 || completed === satRequests.length) {
      onTileProgress?.(completed, satRequests.length);
    }
    const tilePixels = await loadSatelliteTilePixels(tempSatCtx, satelliteZoom, tx, ty, signal, ancestorCache);
    const drawX = (tx - satMinTileX) * TILE_SIZE;
    const drawY = (ty - satMinTileY) * TILE_SIZE;
    if (tilePixels) {
      for (let row = 0; row < TILE_SIZE; row++) {
        const srcOff = row * TILE_SIZE * 4;
        const dstOff = ((drawY + row) * satCanvasWidth + drawX) * 4;
        satBuffer.set(tilePixels.subarray(srcOff, srcOff + TILE_SIZE * 4), dstOff);
      }
    } else {
      // Dark gray placeholder for failed tiles (alpha already 255).
      for (let row = 0; row < TILE_SIZE; row++) {
        const dstOff = ((drawY + row) * satCanvasWidth + drawX) * 4;
        for (let col = 0; col < TILE_SIZE; col++) {
          satBuffer[dstOff + col * 4] = 0x1a;
          satBuffer[dstOff + col * 4 + 1] = 0x1a;
          satBuffer[dstOff + col * 4 + 2] = 0x1a;
        }
      }
    }
  }, Math.max(1, Number(globalTileConcurrency || 20)), signal);

  const cIdx = ((satCanvasHeight >> 1) * satCanvasWidth + (satCanvasWidth >> 1)) * 4;
  console.log(`[Sat Mosaic] ${satCanvasWidth}x${satCanvasHeight} (${satRequests.length} tiles, z${satelliteZoom}) center: r=${satBuffer[cIdx]} g=${satBuffer[cIdx + 1]} b=${satBuffer[cIdx + 2]} a=${satBuffer[cIdx + 3]}`);

  return {
    satDataImg: { data: satBuffer, width: satCanvasWidth, height: satCanvasHeight },
    satMinTileX,
    satMinTileY,
    tileCount: satRequests.length,
  };
};

/**
 * Download the global Terrarium elevation tiles covering `bounds` and return
 * the stitched mosaic in the serializable form the resampler worker consumes
 * (`{ pixels, width, height, zoom, minTileX, minTileY }`).
 *
 * Shared by the plain sampler below and by the BYOD gap-fill path, which needs
 * the raw pixels rather than a closure so they can cross into the worker.
 */
export const fetchTerrariumMosaic = async (
  bounds,
  signal,
  onProgress,
  globalTileConcurrency = 20,
) => {
  const terrainZoom = terrainZoomForBounds(bounds);
  const nw = project(bounds.north, bounds.west, terrainZoom);
  const se = project(bounds.south, bounds.east, terrainZoom);

  const minTileX = Math.floor(nw.x / TILE_SIZE);
  const minTileY = Math.floor(nw.y / TILE_SIZE);
  const maxTileX = Math.floor(se.x / TILE_SIZE);
  const maxTileY = Math.floor(se.y / TILE_SIZE);

  const tileCountX = maxTileX - minTileX + 1;
  const tileCountY = maxTileY - minTileY + 1;
  const canvasWidth = tileCountX * TILE_SIZE;
  const canvasHeight = tileCountY * TILE_SIZE;

  const terrainCanvas = document.createElement('canvas');
  terrainCanvas.width = canvasWidth;
  terrainCanvas.height = canvasHeight;
  const tCtx = terrainCanvas.getContext('2d', { willReadFrequently: true });
  if (!tCtx) throw new Error('Failed to create terrarium canvas context');

  const requests = [];
  for (let tx = minTileX; tx <= maxTileX; tx++) {
    for (let ty = minTileY; ty <= maxTileY; ty++) {
      requests.push({ tx, ty });
    }
  }

  let completed = 0;
  await pMap(
    requests,
    async ({ tx, ty }) => {
      completed++;
      if (completed % 10 === 0 || completed === requests.length) {
        onProgress?.(`${fetchWord('Downloading')} fallback terrain tiles... ${completed}/${requests.length}`);
      }

      const drawX = (tx - minTileX) * TILE_SIZE;
      const drawY = (ty - minTileY) * TILE_SIZE;
      const numTiles = Math.pow(2, terrainZoom);
      const wrappedTx = ((tx % numTiles) + numTiles) % numTiles;
      const terrainUrl = `${TILE_API_URL}/${terrainZoom}/${wrappedTx}/${ty}.png`;

      const img = await loadTerrariumTile(terrainUrl, signal);
      if (img) {
        tCtx.drawImage(img, drawX, drawY);
      } else {
        // Keep a nodata value in failed cells instead of arbitrary flat fill.
        tCtx.fillStyle = 'rgb(0,0,0)';
        tCtx.fillRect(drawX, drawY, TILE_SIZE, TILE_SIZE);
      }
    },
    Math.max(1, Number(globalTileConcurrency || 20)),
    signal,
  );

  await repairTerrariumNoDataTiles({
    ctx: tCtx,
    zoom: terrainZoom,
    minTileX,
    minTileY,
    tileCountX,
    tileCountY,
    signal,
    onProgress,
  });
  await repairTerrariumBlendedTiles({
    ctx: tCtx,
    zoom: terrainZoom,
    minTileX,
    minTileY,
    tileCountX,
    tileCountY,
    signal,
    onProgress,
  });

  const terrainDataImg = tCtx.getImageData(0, 0, canvasWidth, canvasHeight);
  terrainCanvas.width = 0;
  terrainCanvas.height = 0;

  return {
    pixels: terrainDataImg.data,
    width: terrainDataImg.width,
    height: terrainDataImg.height,
    zoom: terrainZoom,
    minTileX,
    minTileY,
    tileCount: requests.length,
  };
};

const createTerrariumHeightSampler = async (
  bounds,
  signal,
  onProgress,
  globalTileConcurrency = 20,
) => {
  const mosaic = await fetchTerrariumMosaic(bounds, signal, onProgress, globalTileConcurrency);

  return (lat, lng) => {
    const p = project(lat, lng, mosaic.zoom);
    const localX = p.x - mosaic.minTileX * TILE_SIZE;
    const localY = p.y - mosaic.minTileY * TILE_SIZE;

    const x = Math.floor(localX);
    const y = Math.floor(localY);
    if (x < 0 || x >= mosaic.width || y < 0 || y >= mosaic.height) {
      return NO_DATA_VALUE;
    }

    const i = (y * mosaic.width + x) * 4;
    return decodeTerrariumHeight(
      mosaic.pixels[i],
      mosaic.pixels[i + 1],
      mosaic.pixels[i + 2],
    );
  };
};

const fillLazNoDataWithGlobalTerrain = async (
  heightMap,
  width,
  height,
  bounds,
  signal,
  onProgress,
  globalTileConcurrency = 20,
) => {
  const missingIndices = [];
  for (let i = 0; i < heightMap.length; i++) {
    if (heightMap[i] === NO_DATA_VALUE || !Number.isFinite(heightMap[i])) {
      missingIndices.push(i);
    }
  }
  if (missingIndices.length === 0) return;

  onProgress?.('Filling LAZ edge gaps with global DEM...');
  const sampleHeight = await createTerrariumHeightSampler(bounds, signal, onProgress, globalTileConcurrency);

  const filledMask = new Uint8Array(heightMap.length);
  const latSpan = bounds.north - bounds.south;
  const lngSpan = bounds.east - bounds.west;

  const cellLatLng = (idx) => {
    const row = Math.floor(idx / width);
    const col = idx - row * width;
    // (the grid's own vertices: services/mapFrame.js)
    return vertexLatLng(bounds, width, height, col, row);
  };

  // The high-res LAZ surface and the coarse global DEM usually sit on different
  // vertical datums (e.g. NAVD88 vs EGM96), so naively pasting global heights
  // leaves a visible step at the footprint edge. Estimate the median offset
  // between the two at the boundary (LAZ cells adjacent to a gap) and shift the
  // global fill by it so the surfaces line up.
  let datumOffset = 0;
  const offsetSamples = [];
  for (let i = 0; i < heightMap.length; i++) {
    const h = heightMap[i];
    if (h === NO_DATA_VALUE || !Number.isFinite(h)) continue;
    const row = Math.floor(i / width);
    const col = i - row * width;
    const neighborIsGap = (
      (col > 0 && heightMap[i - 1] === NO_DATA_VALUE)
      || (col < width - 1 && heightMap[i + 1] === NO_DATA_VALUE)
      || (row > 0 && heightMap[i - width] === NO_DATA_VALUE)
      || (row < height - 1 && heightMap[i + width] === NO_DATA_VALUE)
    );
    if (!neighborIsGap) continue;
    const { lat, lng } = cellLatLng(i);
    const g = sampleHeight(lat, lng);
    if (g !== NO_DATA_VALUE && Number.isFinite(g)) offsetSamples.push(h - g);
  }
  if (offsetSamples.length > 0) {
    offsetSamples.sort((a, b) => a - b);
    datumOffset = offsetSamples[Math.floor(offsetSamples.length / 2)];
  }

  for (let m = 0; m < missingIndices.length; m++) {
    const idx = missingIndices[m];
    const { lat, lng } = cellLatLng(idx);
    const sampled = sampleHeight(lat, lng);

    if (sampled !== NO_DATA_VALUE && Number.isFinite(sampled)) {
      heightMap[idx] = sampled + datumOffset;
      filledMask[idx] = 1;
    }
  }

  // Gentle seam blending on newly filled cells only.
  const scratch = new Float32Array(heightMap.length);
  for (let pass = 0; pass < 2; pass++) {
    scratch.set(heightMap);
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const idx = y * width + x;
        if (!filledMask[idx]) continue;

        let sum = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const v = scratch[(y + dy) * width + (x + dx)];
            if (v !== NO_DATA_VALUE && Number.isFinite(v)) {
              sum += v;
              cnt++;
            }
          }
        }
        if (cnt > 0) {
          heightMap[idx] = scratch[idx] * 0.6 + (sum / cnt) * 0.4;
        }
      }
    }
  }
};

// Math Helpers for Web Mercator Projection (Source of Truth for Fetching)
const MAX_LATITUDE = 85.05112878;

export const project = (lat, lng, zoom) => {
  const d = Math.PI / 180;
  const max = MAX_LATITUDE;
  const latClamped = Math.max(Math.min(max, lat), -max);
  const sin = Math.sin(latClamped * d);

  const z = TILE_SIZE * Math.pow(2, zoom);

  const x = (z * (lng + 180)) / 360;
  const y = z * (0.5 - (0.25 * Math.log((1 + sin) / (1 - sin))) / Math.PI);

  return { x, y };
};

// ─── GPXZ Rate Limit Discovery & State ─────────────────────────────
// Cached state about the user's GPXZ plan limits
let gpxzRateLimitInfo = null;

// Global request pacer shared across ALL concurrent GPXZ fetches.
//
// Per-tile pacing alone is not enough: a map of several tiles or pieces can run several
// fetchGPXZRaw() calls at once, so without a shared gate the aggregate request
// rate is (fetchConcurrency × per-tile chunks) — far over the plan's rps and a
// guaranteed source of 429s. This gate spaces request *starts* globally so the
// combined rate across every tile stays under the plan limit. The reserve-then-
// await pattern is safe: the read and write of gpxzNextSlotAt happen in the same
// synchronous block before any yield, so two callers cannot interleave.
let gpxzNextSlotAt = 0;

// (progress wording while replaying a level's saved sources: services/sourceWording.js)

/**
 * Wait for the next globally-paced GPXZ request slot. Spacing is derived from
 * the probed plan rps with a small safety margin; falls back to 1 rps until the
 * plan is known.
 */
const acquireGpxzSlot = async (signal) => {
  // (the desktop app replaying a level's saved sources for a rebuild: nothing
  // reaches GPXZ, so nothing to pace; a 16k rebuild waited ~40 s here)
  if (globalThis.__mapngReplayingSources) { signal?.throwIfAborted(); return; }
  const plan = gpxzRateLimitInfo;
  const rps = Math.max(1, Number(plan?.rps) || 1);
  // 10% headroom under the advertised rps absorbs timing jitter and the
  // server's own window accounting, which otherwise still trips occasional 429s.
  const minIntervalMs = Math.ceil(1000 / (rps * 0.9));
  const now = performance.now();
  const startAt = Math.max(now, gpxzNextSlotAt);
  gpxzNextSlotAt = startAt + minIntervalMs;
  const wait = startAt - now;
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  signal?.throwIfAborted();
};

/**
 * Probe the GPXZ API to discover the user's plan limits.
 * Makes a lightweight /v1/elevation/point request and reads rate-limit headers.
 * Returns { used, limit, remaining, resetSec, rps, concurrency, plan }
 */
export async function probeGPXZLimits(apiKey, signal) {
  try {
    const resp = await fetch(
      '/api/gpxz/v1/elevation/point?lat=0&lon=0',
      { headers: { 'x-api-key': apiKey }, signal }
    );

    const used = parseInt(resp.headers.get('x-ratelimit-used') || '0', 10);
    const limit = parseInt(resp.headers.get('x-ratelimit-limit') || '100', 10);
    const remainingHeader = resp.headers.get('x-ratelimit-remaining');
    const remaining = remainingHeader !== null ? parseInt(remainingHeader, 10) : Math.max(0, limit - used);
    const resetSec = parseInt(resp.headers.get('x-ratelimit-reset') || '0', 10);

    // Determine plan tier and concurrency from daily limit
    // Free: 100/day, 1 rps → concurrency 1
    // Small: 2,500/day, 10 rps → concurrency 8
    // Large: 7,500/day, 25 rps → concurrency 20
    // Advanced: >7,500/day → concurrency 20
    let plan, rps, concurrency;
    if (limit <= 100) {
      plan = 'free';
      rps = 1;
      concurrency = 1;
    } else if (limit <= 2500) {
      plan = 'small';
      rps = 10;
      concurrency = 8;
    } else {
      plan = 'large';
      rps = 25;
      concurrency = 20;
    }

    const info = { used, limit, remaining, resetSec, rps, concurrency, plan, valid: resp.ok };
    gpxzRateLimitInfo = info;
    console.log(`[GPXZ] Plan: ${plan} | Limit: ${limit}/day | Used: ${used} | Remaining: ${remaining} | Concurrency: ${concurrency}`);
    return info;
  } catch (e) {
    console.warn('[GPXZ] Failed to probe rate limits:', e);
    // Fallback to free-tier assumptions
    const fallback = { used: 0, limit: 100, remaining: 100, resetSec: 0, rps: 1, concurrency: 1, plan: 'free', valid: false };
    gpxzRateLimitInfo = fallback;
    return fallback;
  }
}

/**
 * Update cached rate limit info from response headers (called after each request).
 */
function updateRateLimitFromHeaders(response) {
  if (!gpxzRateLimitInfo) return;
  const used = response.headers.get('x-ratelimit-used');
  const remaining = response.headers.get('x-ratelimit-remaining');
  if (used) gpxzRateLimitInfo.used = parseInt(used, 10);
  if (remaining !== null) {
    gpxzRateLimitInfo.remaining = parseInt(remaining, 10);
  } else if (used) {
    gpxzRateLimitInfo.remaining = Math.max(0, gpxzRateLimitInfo.limit - gpxzRateLimitInfo.used);
  }
}

/**
 * Whether a 429 says the day's calls are used up (as against "too fast", which a
 * short wait cures): the answer's own count of calls left is 0, or its wait is
 * longer than any per-second limit's.
 */
export function gpxzDailyLimitReached(response) {
  const left = response?.headers?.get?.('x-ratelimit-remaining');
  if (left !== null && left !== undefined && left !== '' && Number(left) === 0) return true;
  const wait = Number(response?.headers?.get?.('retry-after'));
  return Number.isFinite(wait) && wait > 120;
}

const NO_DATA_VALUE = -99999;

/**
 * Parse any supported BYOD elevation upload format into a metadata object
 * consumable by the terrain generation pipeline.
 *
 * Supported extensions:
 * - Point cloud: .laz, .las
 * - Raster/text: .tif, .tiff, .asc, .gml, .xml, .zip
 */
// opts: passed to the LAZ/LAS parser ({ near, forceEpsg }: the coordinate system guess for a file that names none)
export const parseElevationFile = async (fileOrFiles, opts = {}) => {
  const files = Array.isArray(fileOrFiles)
    ? fileOrFiles
    : (fileOrFiles ? [fileOrFiles] : []);

  if (files.length === 0) {
    throw new Error('No elevation files selected.');
  }

  const extOf = (file) => String(file?.name || '').toLowerCase().split('.').pop();

  if (files.length > 1) {
    // Group by extension family. Each family has its own tile-merge path.
    const families = {
      asc: (f) => f === 'asc',
      tif: (f) => f === 'tif' || f === 'tiff',
      gml: (f) => f === 'gml' || f === 'xml',
      laz: (f) => f === 'laz' || f === 'las',
    };
    const family = Object.entries(families).find(([, test]) => files.every((file) => test(extOf(file))));
    if (!family) {
      throw new Error('Multiple-file upload requires all files to be the same type (all TIF, all ASC, all GML/XML, or all LAZ/LAS). For mixed formats, upload a ZIP archive instead.');
    }
    switch (family[0]) {
      case 'asc': return parseAscFiles(files);
      case 'tif': return parseTifFiles(files);
      case 'gml': return parseGridFiles(files);
      case 'laz': return parseLazFiles(files, opts);
    }
  }

  const file = files[0];
  const ext = extOf(file);
  if (ext === 'laz' || ext === 'las') {
    return parseLazFile(file, opts);
  }
  return parseRasterOrGridElevationFile(file);
};

/**
 * Acquire the secondary elevation source used to fill gaps in an upload.
 *
 * Uploaded LiDAR rarely covers the whole export area: survey polygons are
 * irregular, and the no-data fill outside them leaves holes (see
 * nodataDetect.js). Rather than synthesising terrain for those gaps, we drop in
 * a real dataset and let the worker blend the seam.
 *
 * Returns the two payload shapes the worker understands:
 *  - `fallbackData` — the global Terrarium mosaic
 *  - `gapFillData`  — geo-referenced rasters (GPXZ hires chunks)
 * GPXZ falls back to the global tiles if the request yields nothing, so a
 * missing key or a failed fetch degrades instead of leaving holes.
 */
const fetchGapFillSource = async ({
  gapFillSource,
  bounds,
  gpxzApiKey,
  signal,
  emitProgress,
  globalTileConcurrency = 20,
}) => {
  const empty = { fallbackData: null, gapFillData: null };
  const mode = String(gapFillSource || GAP_FILL_STANDARD).toLowerCase();
  if (mode === GAP_FILL_NONE) return empty;

  const fetchStandard = async () => {
    emitProgress?.({ status: 'Downloading fallback elevation tiles for gaps...', percent: null });
    try {
      const mosaic = await fetchTerrariumMosaic(
        bounds,
        signal,
        (message) => emitProgress?.({ status: message, percent: null }),
        globalTileConcurrency,
      );
      console.info(`[BYOD] Gap fill: global elevation mosaic ready (${mosaic.tileCount} tiles).`);
      return { fallbackData: mosaic, gapFillData: null };
    } catch (error) {
      if (signal?.aborted) throw error;
      console.warn('[BYOD] Gap fill: global elevation tiles unavailable, leaving gaps to the inpainter:', error);
      return empty;
    }
  };

  if (mode === GAP_FILL_GPXZ) {
    if (!gpxzApiKey) {
      console.warn('[BYOD] Gap fill: GPXZ selected without an API key — using global elevation tiles instead.');
      return fetchStandard();
    }
    emitProgress?.({ status: 'Fetching GPXZ elevation for gaps...', percent: null });
    try {
      const gpxzResult = await fetchGPXZRaw(
        bounds,
        gpxzApiKey,
        (message) => emitProgress?.({ status: message, percent: null }),
        signal,
      );
      if (gpxzResult?.data?.length) {
        console.info(`[BYOD] Gap fill: GPXZ returned ${gpxzResult.data.length} raster chunk(s).`);
        return { fallbackData: null, gapFillData: gpxzResult.data };
      }
      console.warn('[BYOD] Gap fill: GPXZ returned no data — using global elevation tiles instead.');
    } catch (error) {
      if (signal?.aborted) throw error;
      console.warn('[BYOD] Gap fill: GPXZ request failed — using global elevation tiles instead:', error);
    }
    return fetchStandard();
  }

  return fetchStandard();
};

/**
 * Fetch high-resolution elevation data from the GPXZ hires-raster API.
 *
 * Flow:
 *  1. Probe the user's plan limits (once per session) to set concurrency + per-worker delay.
 *  2. Sample five representative points to decide whether to smooth the output
 *     (coarse-resolution data is common outside urban areas).
 *  3. Chunk the bounding box into ≤9 km² pieces (the API limit is 10 km²) with
 *     ~220 m overlaps so tile seams don't leave gaps after merging.
 *  4. Fetch chunks concurrently at plan-appropriate parallelism with retry logic
 *     for 429 rate-limit responses and mid-stream network failures.
 *
 * @returns {{ data, smooth, rawArrayBuffers, hadChunkFailures } | null}
 */
// GPXZ answers kept for a day, on the website (the browser's Cache storage; the desktop app keeps them in its
// download cache, desktop/main.js and the runner's recorder). Every GPXZ tile is a counted call: a map generated
// again, or generated after the source comparison had fetched the same tiles, asks for nothing twice.
const GPXZ_CACHE = 'mapng-gpxz-v1';
const GPXZ_CACHE_MS = 24 * 3600 * 1000;
const gpxzCacheUsable = () => typeof caches !== 'undefined' && typeof location !== 'undefined' && /^https?:$/.test(location.protocol);
async function gpxzFetch(url, init) {
  if (!gpxzCacheUsable()) return fetch(url, init);
  let store = null;
  try {
    store = await caches.open(GPXZ_CACHE);
    const hit = await store.match(url);
    if (hit && Date.now() - Number(hit.headers.get('x-mapng-saved') || 0) < GPXZ_CACHE_MS) return hit;
  } catch { store = null; }
  const live = await fetch(url, init);
  if (store && live.status === 200) {
    try {
      const headers = new Headers(live.headers); headers.set('x-mapng-saved', String(Date.now()));
      await store.put(url, new Response(await live.clone().arrayBuffer(), { status: 200, headers }));
      // (older answers dropped as new ones come in)
      for (const req of await store.keys()) { const r = await store.match(req); if (r && Date.now() - Number(r.headers.get('x-mapng-saved') || 0) >= GPXZ_CACHE_MS) await store.delete(req); }
    } catch { /* no room: the answer is still used */ }
  }
  return live;
}

/** The area Generate asks elevation for, for a map this wide (m) centred here: the comparison asks for the same. */
export const gpxzMapBounds = (center, widthM) => computeMetricFetchBounds({ lat: Number(center.lat), lng: normalizeLng(Number(center.lng)) }, widthM, widthM);

/** How many GPXZ calls fetchGPXZRaw makes for these bounds: its raster tiles and one check of the data's resolution. */
export function gpxzCallsFor(bounds) {
  const BUFFER_DEG = 0.002;
  const latSpan = bounds.north - bounds.south; const lngSpan = bounds.east - bounds.west;
  const perLat = 111320; const perLng = 111320 * Math.cos((((bounds.north + bounds.south) / 2) * Math.PI) / 180);
  const { rows, cols } = gpxzChunkGrid((latSpan * perLat) / 1000, (lngSpan * perLng) / 1000, (2 * BUFFER_DEG * perLat) / 1000, (2 * BUFFER_DEG * perLng) / 1000);
  return rows * cols + 1;
}

export const fetchGPXZRaw = async (bounds, apiKey, onProgress, signal, { skipBox = null } = {}) => {
  try {
    signal?.throwIfAborted();
    // 1. Probe rate limits if not already known
    if (!gpxzRateLimitInfo) {
      onProgress?.(replayingSources() ? 'Reading saved GPXZ account limits...' : 'Checking GPXZ account limits...');
      await probeGPXZLimits(apiKey, signal);
    }

    const rateInfo = gpxzRateLimitInfo;
    // pMap parallelism per tile; the global acquireGpxzSlot() gate (not this
    // number) is what actually bounds the aggregate request rate across tiles.
    const concurrency = rateInfo?.concurrency || 1;

    // 2. Check resolution profile via Points API.
    // Sample center + near-corners so smoothing reflects mixed-coverage areas.
    const centerLat = (bounds.north + bounds.south) / 2;
    const centerLng = (bounds.east + bounds.west) / 2;
    const latInset = (bounds.north - bounds.south) * 0.2;
    const lngInset = (bounds.east - bounds.west) * 0.2;
    const sampledLatLons = [
      [centerLat, centerLng],
      [bounds.north - latInset, bounds.west + lngInset],
      [bounds.north - latInset, bounds.east - lngInset],
      [bounds.south + latInset, bounds.west + lngInset],
      [bounds.south + latInset, bounds.east - lngInset],
    ];

    let shouldSmooth = false;
    try {
      // Pace the points check through the same global gate as raster requests.
      await acquireGpxzSlot(signal);
      const latlons = sampledLatLons.map(([lat, lng]) => `${lat},${lng}`).join('|');
      const pointsUrl = `/api/gpxz/v1/elevation/points?latlons=${encodeURIComponent(latlons)}`;
      const pointsResp = await gpxzFetch(pointsUrl, {
        headers: { "x-api-key": apiKey },
        signal,
      });
      if (pointsResp.ok) {
        const pointsData = await pointsResp.json();
        if (pointsData.results && pointsData.results.length > 0) {
          // (points on the water left out where land was sampled too: a sea
          // floor model's 450 m says nothing of the land's data, and half a
          // waterfront area over the river blurred Manhattan's 1 m lidar
          // into the river bed, its streets under the sea)
          const all = pointsData.results.filter((r) => Number.isFinite(Number(r?.resolution)));
          const land = all.filter((r) => !/bathymetry|gebco|emod/i.test(String(r?.data_source || "")));
          // (all of them on the water: nothing says the land is coarse, and
          // water is flat; not smoothed)
          const resolutions = land.map((r) => Number(r.resolution));

          if (resolutions.length > 0) {
            const coarseCount = resolutions.filter((r) => r > 2).length;
            const sorted = [...resolutions].sort((a, b) => a - b);
            const median = sorted[Math.floor(sorted.length / 2)];
            const minRes = sorted[0];
            const maxRes = sorted[sorted.length - 1];

            // Smooth only when coarse data dominates; avoids over-smoothing mixed high-res areas.
            shouldSmooth = coarseCount >= Math.ceil(resolutions.length / 2) && median > 2;

            console.log(
              `[GPXZ] Sampled resolution profile: min=${minRes}m median=${median}m max=${maxRes}m; coarse=${coarseCount}/${resolutions.length}; smooth=${shouldSmooth}`,
            );
          }
        }
      }
    } catch (e) {
      console.warn("[GPXZ] Failed to check resolution:", e);
    }

    // 2. Calculate Area & Tiles
    // Calculate Area in km²
    const latDist = (bounds.north - bounds.south) * 111.32;
    const avgLatRad = (((bounds.north + bounds.south) / 2) * Math.PI) / 180;
    const lonDist = (bounds.east - bounds.west) * 111.32 * Math.cos(avgLatRad);
    const areaKm2 = latDist * lonDist;

    console.log(`[GPXZ] Total Requested Area: ${areaKm2.toFixed(2)} km²`);

    // GPXZ's limit is 10 km² a request, overlap included
    const BUFFER_DEG = 0.002; // ~220m overlap to prevent seams

    // Calculate grid size
    const latSpan = bounds.north - bounds.south;
    const lngSpan = bounds.east - bounds.west;

    const metersPerDegLat = 111320;
    const metersPerDegLng = 111320 * Math.cos(avgLatRad);


    // (each request is the chunk plus its overlap, and GPXZ refuses one over
    // 10 km²: the grid is sized on what is actually asked for, services/gpxzChunks.js)
    const { rows, cols } = gpxzChunkGrid(
      (latSpan * metersPerDegLat) / 1000, (lngSpan * metersPerDegLng) / 1000,
      (2 * BUFFER_DEG * metersPerDegLat) / 1000, (2 * BUFFER_DEG * metersPerDegLng) / 1000,
    );

    const requests = [];

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const s = bounds.south + r * (latSpan / rows);
        const n = bounds.south + (r + 1) * (latSpan / rows);
        const w = bounds.west + c * (lngSpan / cols);
        const e = bounds.west + (c + 1) * (lngSpan / cols);

        // Normalize longitudes to [-180, 180]
        const normW = normalizeLng(w);
        const normE = normalizeLng(e);

        // Check for dateline crossing
        if (w < e && normW > normE) {
          // Split into two requests
          // Add buffer to internal edges too
          requests.push({
            north: n + BUFFER_DEG,
            south: s - BUFFER_DEG,
            west: normW - BUFFER_DEG,
            east: 180,
          });
          requests.push({
            north: n + BUFFER_DEG,
            south: s - BUFFER_DEG,
            west: -180,
            east: normE + BUFFER_DEG,
          });
        } else {
          requests.push({
            north: n + BUFFER_DEG,
            south: s - BUFFER_DEG,
            west: normW - BUFFER_DEG,
            east: normE + BUFFER_DEG,
          });
        }
      }
    }

    // (background areas: a tile wholly inside them isn't asked for; the 30 m
    // gap fill covers it, as it does a failed tile)
    let skippedForBackground = 0;
    if (skipBox) {
      for (let i = requests.length - 1; i >= 0; i--) if (skipBox(requests[i])) { requests.splice(i, 1); skippedForBackground++; }
      if (skippedForBackground) console.log(`[GPXZ] ${skippedForBackground} tile(s) wholly in background areas left out (30 m there).`);
    }
    console.log(`[GPXZ] Split into ${requests.length} tiles (with overlap). Concurrency: ${concurrency}, global pace: ${Math.ceil(1000 / (Math.max(1, Number(gpxzRateLimitInfo?.rps) || 1) * 0.9))}ms/req`);
    onProgress?.(replayingSources() ? `Reading ${requests.length} saved GPXZ tiles...` : `Fetching ${requests.length} GPXZ tiles (${rateInfo?.plan || 'free'} plan, ${concurrency}x concurrent)...`);

    let completedChunks = 0;
    // (the day's GPXZ calls are used up: asking again for every remaining tile,
    // five times each, only adds refusals; the rest goes to the 30 m fill)
    let dailyLimitReached = false;
    const results = await pMap(
      requests,
      async (reqBounds) => {
        const url = `/api/gpxz/v1/elevation/hires-raster?bbox_top=${reqBounds.north}&bbox_bottom=${reqBounds.south}&bbox_left=${reqBounds.west}&bbox_right=${reqBounds.east}&res_m=best&projection=best&tight_bounds=false`;

        // Retry logic for 429 Rate Limit AND network errors
        let result = null;
        let retries = 0;
        const MAX_RETRIES = 5;

        while (retries < MAX_RETRIES) {
          if (dailyLimitReached) return null;
          // Globally pace request starts across every concurrent tile.
          await acquireGpxzSlot(signal);
          let response = null;
          try {
            response = await gpxzFetch(url, { headers: { "x-api-key": apiKey }, signal });
          } catch (fetchErr) {
            // Network error (ERR_QUIC_PROTOCOL_ERROR, Failed to fetch, etc.)
            const waitTime = 2000 * Math.pow(2, retries);
            console.warn(
              `[GPXZ] Network error: ${fetchErr.message}. Retrying in ${waitTime}ms... (attempt ${retries + 1}/${MAX_RETRIES})`,
            );
            onProgress?.(`Network error — retrying in ${Math.ceil(waitTime / 1000)}s...`);
            await new Promise((r) => setTimeout(r, waitTime));
            retries++;
            continue;
          }

          if (response.status === 429) {
            updateRateLimitFromHeaders(response);
            if (gpxzDailyLimitReached(response)) {
              dailyLimitReached = true;
              console.warn('[GPXZ] Daily limit reached: no more tiles asked for today.');
              onProgress?.('GPXZ daily limit reached: the rest uses 30 m data');
              return null;
            }
            // Use retry-after header if available, otherwise exponential backoff
            const retryAfter = response.headers.get('retry-after');
            const waitTime = retryAfter
              ? parseInt(retryAfter, 10) * 1000 + 200 // Add small buffer
              : 2000 * Math.pow(2, retries); // Exponential backoff: 2s, 4s, 8s, 16s, 32s
            console.warn(
              `[GPXZ] Rate limit hit (429). Retrying in ${waitTime}ms... (attempt ${retries + 1}/${MAX_RETRIES})`,
            );
            onProgress?.(`Rate limited — retrying in ${Math.ceil(waitTime / 1000)}s...`);
            await new Promise((r) => setTimeout(r, waitTime));
            retries++;
            continue;
          }

          if (!response.ok) {
            console.error(`[GPXZ] Tile Error: ${response.status}`);
            return null;
          }

          // Update cached rate limit info from response headers
          updateRateLimitFromHeaders(response);

          // Read the body — this can also fail mid-stream on flaky connections
          try {
            const arrayBuffer = await response.arrayBuffer();
            const tiff = await GeoTIFF.fromArrayBuffer(arrayBuffer);
            const image = await tiff.getImage();
            const rasters = await image.readRasters();
            const raster = rasters[0];
            await tiff.close();
            result = { image, raster, arrayBuffer };
            break;
          } catch (bodyErr) {
            const waitTime = 2000 * Math.pow(2, retries);
            console.warn(
              `[GPXZ] Body read error: ${bodyErr.message}. Retrying in ${waitTime}ms... (attempt ${retries + 1}/${MAX_RETRIES})`,
            );
            onProgress?.(`Download interrupted — retrying in ${Math.ceil(waitTime / 1000)}s...`);
            await new Promise((r) => setTimeout(r, waitTime));
            retries++;
            continue;
          }
        }

        if (!result) {
          console.error(`[GPXZ] Tile failed after ${MAX_RETRIES} retries`);
          return null;
        }

        completedChunks++;
        const remaining = gpxzRateLimitInfo?.remaining;
        const quotaInfo = remaining != null && !replayingSources() ? ` (${remaining} API calls remaining today)` : '';
        onProgress?.(`${fetchWord()} GPXZ tiles... ${completedChunks}/${requests.length}${quotaInfo}`);

        return result;
      },
      concurrency,
    );

    const validResults = results.filter((r) => r !== null);
    const hadChunkFailures = validResults.length < requests.length || skippedForBackground > 0;

    if (validResults.length === 0) return null;

    const rawArrayBuffers = validResults.map((r) => r.arrayBuffer);
    if (hadChunkFailures) {
      console.warn(`[GPXZ] ${requests.length - validResults.length}/${requests.length} chunks failed. Terrarium fallback will be enabled for gap recovery.`);
    }
    return { data: validResults, smooth: shouldSmooth, rawArrayBuffers, hadChunkFailures };
  } catch (e) {
    console.error("Failed to fetch GPXZ terrain:", e);
    return null;
  }
};

/**
 * Fetch 1-metre DEM tiles from the USGS 3DEP National Map API.
 * Only covers CONUS, Alaska, and Hawaii — callers must check coverage first.
 *
 * Queries the USGS TNM Access product catalogue for GeoTIFF DEM tiles that
 * intersect the requested bounding box, then downloads them sequentially to
 * avoid memory exhaustion (1 m tiles are large). Retries transient network
 * failures up to MAX_RETRIES times with linear back-off.
 *
 * @returns {{ data: Array<{image, raster}>, rawArrayBuffers: ArrayBuffer[] } | null}
 */
const fetchUSGSRaw = async (bounds, onProgress, signal, { metersPerPixel = 1 } = {}) => {
  try {
    signal?.throwIfAborted();
    // (a box across the date line: each side on its own, the far Aleutians; TNM's answers past ±180 were unreliable)
    const boxes = bounds.east > 180
      ? [{ ...bounds, east: 180 }, { ...bounds, west: -180, east: bounds.east - 360 }]
      : bounds.west < -180
        ? [{ ...bounds, west: bounds.west + 360, east: 180 }, { ...bounds, west: -180 }]
        : [bounds];
    // First the 3DEP image service: the map's own box, 1 m surveys only, mosaicked by USGS (services/usgsWindow.js).
    // The tiles were downloaded whole before: 150 to 450 MB each, four at most, as the catalogue listed them.
    try {
      const pieces = []; let answered = true;
      onProgress?.('Reading USGS 1 m elevation for the map...');
      for (const box of boxes) {
        const got = await readUsgsImageService(box, { metersPerPixel, signal, onProgress: (i, n) => onProgress?.(`Reading USGS 1 m elevation for the map: piece ${i}/${n}...`) });
        if (!got) { answered = false; break; }
        pieces.push(...got);
      }
      if (answered) {
        if (!pieces.length) { console.log('[USGS] The 1 m surveys have nothing for these bounds.'); return null; }
        const bytes = pieces.reduce((a, p) => a + p.arrayBuffer.byteLength, 0);
        console.info(`[USGS] image service: ${pieces.length} piece(s), ${(bytes / 2 ** 20).toFixed(1)} MB`);
        return { data: pieces.map(({ image, raster, noData }) => ({ image, raster, noData })), rawArrayBuffers: pieces.map((p) => p.arrayBuffer) };
      }
    } catch (e) {
      if (signal?.aborted) throw e;
      console.warn('[USGS] The image service did not answer; reading the survey files in place instead:', e);
    }
    onProgress?.('Asking the USGS catalogue for 1 m tiles...');
    const results = [];
    for (const box of boxes) {
      // Only the part of each tile under the map is read (services/usgsWindow.js): the tiles are 150 to
      // 450 MB each and were downloaded whole, four at most and as listed, neighbours included.
      const windows = await readUsgsWindows(box, {
        signal,
        onProgress: (i, n) => onProgress?.(`Reading USGS 1 m tile ${i + 1}/${n} (only the part under the map)...`),
      });
      if (windows === null) { console.warn('[USGS] The catalogue did not answer.'); return null; }
      for (const w of windows) results.push({ ...w, layerIndex: results.length });
    }
    if (results.length === 0) {
      console.log('[USGS] No 1 m tiles for these bounds.');
      return null;
    }
    console.info(`[USGS] ${results.length} tile window(s), ${(results.reduce((a, r) => a + r.bytes, 0) / 2 ** 20).toFixed(1)} MB of heights: ${results.map((r) => r.title).join('; ')}`);
    // (no whole source files any more: the GeoTIFF export builds its own from the map's heights)
    return { data: results, rawArrayBuffers: [] };
  } catch (e) {
    if (signal?.aborted) throw e;
    console.warn("Failed to load USGS terrain:", e);
    return null;
  }
};

/**
 * Minimal concurrent map. Runs up to `concurrency` promises at once, collects
 * results in original order, and handles errors by storing null for failed items.
 * Checks the abort signal before starting each item so callers can cancel early.
 */
async function pMap(items, mapper, concurrency, signal) {
  const results = new Array(items.length);
  let index = 0;

  const next = async () => {
    while (index < items.length) {
      signal?.throwIfAborted();
      const i = index++;
      try {
        results[i] = await mapper(items[i]);
      } catch (e) {
        if (e?.name !== 'AbortError') console.error(`Error processing item ${i}`, e);
        results[i] = null;
      }
    }
  };

  const workers = [];
  for (let i = 0; i < concurrency; i++) {
    workers.push(next());
  }
  await Promise.all(workers);
  return results;
}

// (through the download cache in the browser: services/dataCache.js)
const loadImage = (url, signal) => loadDataImage(url, signal);
// A global elevation tile. From Amazon's public storage; where that cannot be reached (some networks reach
// mapng.com and the satellite tiles but not Amazon: a 1 km Generate failed with every elevation tile missing),
// from Mapterhorn's tiles instead (its own 30 m base, or lidar where it has some: the same tiles the free lidar
// source reads, through MapNG's cache), and last through MapNG's own address (worker/terrariumRelay.js), which
// passes Amazon's tile on. Once a direct download has failed twice and another way has answered, the rest of
// the session does not wait on Amazon first.
export const TERRARIUM_RELAY_URL = '/api/terrarium';
const MAPTERHORN_BASE_ZOOM = 12;     // Mapterhorn has every tile down to here; deeper only where there is lidar
let amazonUnreachable = false;
/** A Terrarium tile's place (z, x, y; 256 px) from its address. */
const terrariumTileOf = (url) => { const m = /\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(url); return m ? { z: Number(m[1]), x: Number(m[2]), y: Number(m[3]) } : null; };
/**
 * The same 256 px tile made from Mapterhorn's 512 px tiles (one zoom less covers the same ground at the same
 * detail): the deepest tile there is over it, its heights read off and written out again in the same encoding,
 * so the rest of Generate reads it like Amazon's. Null where Mapterhorn has nothing coarse enough (below z13).
 */
export async function terrariumTileFromMapterhorn({ z, x, y }, signal, loadTile = loadMapterhornTile) {
  for (let up = 1; z - up >= MAPTERHORN_BASE_ZOOM; up++) {
    const mz = z - up; const scale = 2 ** up; const tx = Math.floor(x / scale); const ty = Math.floor(y / scale);
    let heights = null;
    try { heights = await loadTile(mz, tx, ty, { signal }); } catch (e) { if (signal?.aborted) throw e; }
    if (!heights) continue;
    // (this tile's part of the 512 px tile: 256 px of it one zoom up, 128 px two zooms up...)
    const part = 512 / scale; const x0 = (x - tx * scale) * part; const y0 = (y - ty * scale) * part;
    const canvas = document.createElement('canvas'); canvas.width = TILE_SIZE; canvas.height = TILE_SIZE;
    const ctx = canvas.getContext('2d'); const out = ctx.createImageData(TILE_SIZE, TILE_SIZE);
    const at = (px, py) => heights[Math.min(511, Math.max(0, py)) * 512 + Math.min(511, Math.max(0, px))];
    for (let r = 0; r < TILE_SIZE; r++) {
      for (let c = 0; c < TILE_SIZE; c++) {
        // (heights are stretched, never colours: a blended colour is a wrong height)
        const fx = x0 + ((c + 0.5) * part) / TILE_SIZE - 0.5; const fy = y0 + ((r + 0.5) * part) / TILE_SIZE - 0.5;
        const ix = Math.floor(fx); const iy = Math.floor(fy); const u = fx - ix; const v = fy - iy;
        const a = at(ix, iy); const b = at(ix + 1, iy); const d = at(ix, iy + 1); const e = at(ix + 1, iy + 1);
        const bad = a < -30000 || b < -30000 || d < -30000 || e < -30000;
        const h = bad ? null : a * (1 - u) * (1 - v) + b * u * (1 - v) + d * (1 - u) * v + e * u * v;
        const o = (r * TILE_SIZE + c) * 4;
        if (h === null) { out.data[o] = 0; out.data[o + 1] = 0; out.data[o + 2] = 0; } else {
          const value = Math.max(0, Math.min(65535.996, h + 32768));
          out.data[o] = Math.floor(value / 256); out.data[o + 1] = Math.floor(value) % 256; out.data[o + 2] = Math.floor((value - Math.floor(value)) * 256);
        }
        out.data[o + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
    return canvas;
  }
  return null;
}
async function loadTerrariumTile(url, signal) {
  const attempt = async (u) => { try { return await loadImage(u, signal); } catch (e) { if (signal?.aborted) throw e; return null; } };
  if (!amazonUnreachable) {
    const direct = (await attempt(url)) || (await attempt(url));
    if (direct) return direct;
  }
  const tile = terrariumTileOf(url);
  const said = amazonUnreachable;
  const fromMapterhorn = tile ? await terrariumTileFromMapterhorn(tile, signal) : null;
  if (fromMapterhorn) {
    if (!said) console.warn('[Elevation] Amazon\'s tile storage could not be reached: the global elevation comes from Mapterhorn\'s tiles (© Mapterhorn and its open-data sources, mapterhorn.com/attribution).');
    amazonUnreachable = true;
    return fromMapterhorn;
  }
  const relayed = await attempt(url.replace(TILE_API_URL, TERRARIUM_RELAY_URL));
  if (relayed) {
    if (!said) console.warn('[Elevation] Amazon\'s tile storage could not be reached: the global elevation tiles come through mapng.com.');
    amazonUnreachable = true;
    return relayed;
  }
  return amazonUnreachable ? attempt(url) : null;
}

const SAT_TEX_MAX_SIZE = 8192;

// Grids up to 4096 hand the lossless satellite canvas to the hybrid texture
// (one JPEG generation fewer in the export path); larger grids free it at once,
// since holding it through OSM/hybrid generation exhausted memory at 16k.
const keepSatelliteCanvasForHybrid = (gridWidth) => gridWidth <= BASE_TEXTURE_SCALE_MAX_GRID;
const releaseCanvas = (canvas) => {
  if (canvas) { canvas.width = 0; canvas.height = 0; }
};

// Converts a satellite canvas to a blob URL, capping at SAT_TEX_MAX_SIZE to
// avoid GPU upload failures at extreme resolutions (e.g. 16k dev mode).
// Uses OffscreenCanvas.convertToBlob() when available so JPEG encoding runs
// off the main thread, preventing the visible freeze that canvas.toBlob()
// causes in Chrome right after a progress status update.
const canvasToSatelliteBlobUrl = async (srcCanvas) => {
  console.log(`[Sat URL] srcCanvas: ${srcCanvas.width}x${srcCanvas.height}`);

  // Sample the center pixel of the source canvas to detect a blank/black canvas
  // early — a GPU-backed canvas can silently lose its data under memory pressure.
  try {
    const sCtx = srcCanvas.getContext('2d');
    if (sCtx) {
      const cx = srcCanvas.width >> 1, cy = srcCanvas.height >> 1;
      const px = sCtx.getImageData(cx, cy, 1, 1).data;
      console.log(`[Sat URL] srcCanvas center pixel: r=${px[0]} g=${px[1]} b=${px[2]} a=${px[3]}`);
    } else {
      console.warn('[Sat URL] srcCanvas.getContext("2d") returned null');
    }
  } catch (e) {
    console.warn('[Sat URL] could not sample srcCanvas:', e.message);
  }

  // Yield so Vue can flush the preceding onProgress status update before the
  // encode starts, preventing a perceived freeze/flicker in the loading modal.
  await new Promise(r => setTimeout(r, 0));

  const needsDownscale = srcCanvas.width > SAT_TEX_MAX_SIZE || srcCanvas.height > SAT_TEX_MAX_SIZE;
  const targetW = needsDownscale ? Math.round(srcCanvas.width  * Math.min(SAT_TEX_MAX_SIZE / srcCanvas.width,  SAT_TEX_MAX_SIZE / srcCanvas.height)) : srcCanvas.width;
  const targetH = needsDownscale ? Math.round(srcCanvas.height * Math.min(SAT_TEX_MAX_SIZE / srcCanvas.width,  SAT_TEX_MAX_SIZE / srcCanvas.height)) : srcCanvas.height;

  let blob = null;
  // Prefer OffscreenCanvas path: encoding + optional downscale run off the main
  // thread. When downscaling, use createImageBitmap with resize options to avoid
  // creating a second GPU-backed canvas (saves ~256 MB at 16k).
  if (typeof OffscreenCanvas !== 'undefined') {
    try {
      let source = srcCanvas;
      if (needsDownscale) {
        source = await createImageBitmap(srcCanvas, { resizeWidth: targetW, resizeHeight: targetH, resizeQuality: 'high' });
        console.log(`[Sat URL] capped ${srcCanvas.width}x${srcCanvas.height} → ${targetW}x${targetH} via ImageBitmap`);
      }
      const offscreen = new OffscreenCanvas(targetW, targetH);
      offscreen.getContext('2d').drawImage(source, 0, 0);
      if (source !== srcCanvas && 'close' in source) source.close();
      blob = await offscreen.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
      console.log(`[Sat URL] OffscreenCanvas encode — blob=${blob ? `${(blob.size/1024).toFixed(0)} KB` : 'null'}`);
    } catch (e) {
      console.warn('[Sat URL] OffscreenCanvas path failed, falling back:', e.message);
    }
  }
  if (!blob) {
    // Fallback: draw to a regular canvas (creates second backing store if downscaling)
    let canvas = srcCanvas;
    if (needsDownscale) {
      const scaled = document.createElement('canvas');
      scaled.width  = targetW;
      scaled.height = targetH;
      const scaledCtx = scaled.getContext('2d');
      if (scaledCtx) scaledCtx.drawImage(srcCanvas, 0, 0, targetW, targetH);
      canvas = scaled;
    }
    blob = await new Promise(r => canvas.toBlob(b => r(b), 'image/jpeg', 0.95));
    console.log(`[Sat URL] canvas.toBlob fallback — blob=${blob ? `${(blob.size/1024).toFixed(0)} KB` : 'null'}`);
    if (canvas !== srcCanvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  const url = blob ? URL.createObjectURL(blob) : '';
  console.log(`[Sat URL] result: ${url ? 'ok' : 'empty'}`);
  return url;
};

/**
 * Fetch and assemble a complete TerrainData object for the given centre point.
 *
 * Elevation pipeline (first successful source wins):
 *   1. GPXZ hires-raster (if useGPXZ + key provided)
 *   2. USGS 1 m DEM (if useUSGS and location is within CONUS / Alaska / Hawaii)
 *   3. AWS Terrarium global tiles (always fetched as satellite-texture fallback)
 *
 * Satellite texture is sourced from Esri World Imagery. Base zoom is 17
 * (~1.2 m/px) and is reduced by floor(processingMetersPerPixel / 4) when
 * processingMetersPerPixel > 1 to reduce fetch/memory load.
 *
 * Both height and image resampling are performed off-thread via a Web Worker
 * to avoid blocking the main thread during the expensive per-pixel loop.
 *
 * @param {object}   center             - { lat, lng }
 * @param {number}   resolution         - Output pixel size (= metres, at 1 m/px)
 * @param {boolean}  includeOSM         - Fetch OSM features and generate textures
 * @param {boolean}  useUSGS            - Attempt USGS 1 m DEM first
 * @param {boolean}  useGPXZ            - Attempt GPXZ hires elevation first
 * @param {boolean}  useKRON86          - Attempt KRON86 (Poland only) first
 * @param {string}   gpxzApiKey         - GPXZ API key (required when useGPXZ)
 * @param {string}   [baseColor]        - Tint for OSM texture generation
 * @param {Function} [onProgress]       - Callback(statusString) for UI progress updates
 * @param {AbortSignal} [signal]        - Cancellation signal
 * @param {object}   [generationOptions]
 * @returns {Promise<object>} TerrainData — heightMap, bounds, satellite/OSM textures, …
 */
// the map textures' encodes may overlap in the desktop app's own process up to this size (see where it is used)
const OVERLAP_ENCODES_MAX_PX = 4096;
export const fetchTerrainData = async (
  center,
  resolution,
  includeOSM = false,
  useUSGS = false,
  useGPXZ = false,
  useKRON86 = false,
  gpxzApiKey = "",
  baseColor = undefined,
  onProgress,
  signal,
  generationOptions = {},
) => {
  // a chunked level (services/chunkedGenerate.js): every chunk's data fetched into the download cache, then a coarse
  // overview for the previews; the export generates the chunks again from the cache
  if (generationOptions?.chunked && !generationOptions.targetBounds) {
    const { chunked, ...rest } = generationOptions;
    const { generateChunked } = await import('./chunkedGenerate.js');
    const fetchArgs = { includeOSM: !!includeOSM, useUSGS: !!useUSGS, useGPXZ: !!useGPXZ, useKRON86: !!useKRON86 };
    // (each chunk's own lines as "Chunk 3 of 43: <line>": the progress card counts chunks with them,
    // services/generationProgress.js parseChunkStatus, instead of running through every stage once per chunk)
    let current = null;
    const chunkLine = (update) => {
      if (!current || !onProgress) return onProgress?.(update);
      const prefix = `Chunk ${current.chunk} of ${current.of}: `;
      return onProgress(typeof update === 'string' ? prefix + update : (update && typeof update === 'object' ? { ...update, status: prefix + (update.status || '') } : update));
    };
    const td = await generateChunked({
      fetch: (c, size, o) => fetchTerrainData(c, size, includeOSM, useUSGS, useGPXZ, useKRON86, gpxzApiKey, baseColor, o?.chunkPrefetch ? chunkLine : onProgress, signal, o),
      center, W: chunked.W, H: chunked.H, mpp: Number(chunked.mpp) || 1, footprint: rest.footprint, generationOptions: rest,
      // (tests: small chunks, so a seam can be looked at on a small level)
      ...(Number(chunked.size) > 0 ? { size: Number(chunked.size), overlap: Number(chunked.overlap) || 0 } : {}),
      // (a map of several tiles: the tiles fetched whole for their asset files, services/tileAssets.js)
      ...(Array.isArray(chunked.tileRects) ? { tileRects: chunked.tileRects, prefetch: chunked.prefetch || null } : {}),
      onStatus: (st) => {
        current = st.overview ? null : st;
        onProgress?.(st.overview ? 'Chunked level: making the overview for the previews…' : `Chunk ${st.chunk} of ${st.of}: starting…`);
        if (st.tile) console.log(`[Chunked] step ${st.chunk} of ${st.of} is tile ${st.tile}, fetched whole for its asset files.`);
      },
      log: (m) => console.log(`[Chunked] ${m}`),
    });
    td.chunked.fetchArgs = fetchArgs;
    return td;
  }
  const {
    keepSourceGeoTiffs = true,
    generateOSMTextureAsset = true,
    generateHybridTextureAsset = true,
    generateGameTextureAsset = true,
    globalTileConcurrency = 20,
    processingMetersPerPixel = 1,
    targetBounds = null,
    flat = false,
    raw = false,
    // free Mapterhorn lidar where it exists (elevation source "mapterhorn")
    useMapterhorn = false,
    // the source tried when the chosen one has nothing here, before the global 30 m (elevationFallback.js)
    fallbackSource = '',
    // buildings, woods and viaduct decks taken out of the global 30 m (dsmGround.js); off: as downloaded
    groundFilter = true,
    // river water brought down to its banks on the global 30 m (waterBanks.js); off: as downloaded
    lowerWater = true,
    // roads aligned, smoothed and levelled into the terrain (roadSnap.js, roadSmoother.js); off: left as they are
    smoothRoads = true,
    // background areas (backgroundMask.js): no objects there, data at lower detail
    backgroundMask = null,
    // a footprint (tiles in step 1, services/batchShape.js): rects [[x, y, w, h]...] on this grid's pixels (rows from
    // the north). Data outside it is skipped or fetched coarse, as in a background area; its heights are stretched
    // from the footprint's edge; the map keeps it (terrainData.footprint) for the previews and the export.
    footprint = null,
    // the tiles the map was made from (App.vue; services/tileLayout.js tilesFromTerrain): kept with the map as given
    tiles = null,
    // road mode: the stretch and its width (App.vue): kept with the map as given
    road = null,
  } = generationOptions || {};
  // the grid: `resolution` pixels a side, or { width, height } for a rectangle (a footprint's bounding box: tiles in
  // step 1, refs/output/tiles-plan.md). Sizes that follow the grid take its long side.
  const gridW = typeof resolution === 'object' ? Math.round(Number(resolution.width)) : Number(resolution);
  const gridH = typeof resolution === 'object' ? Math.round(Number(resolution.height)) : Number(resolution);
  const longSide = Math.max(gridW, gridH);
  const backgroundAt = backgroundMask ? backgroundLookup(backgroundMask, { n: 1024, metersAcross: longSide * (Number(processingMetersPerPixel) || 1) }) : null;
  const backgroundSkip = backgroundAt ? makeSkipBox(backgroundAt, backgroundMask.bounds) : null;
  const fp = hasShape(footprint) ? footprint : null;
  let skipBox = backgroundSkip;   // (with a footprint: set once the bounds are known)
  let footprintBoxes = null;
  // Normalize longitude to handle world wrapping
  const normalizedCenter = {
    lat: center.lat,
    lng: normalizeLng(center.lng),
  };
  const effectiveMetersPerPixel = Number.isFinite(Number(processingMetersPerPixel)) && Number(processingMetersPerPixel) > 0
    ? Number(processingMetersPerPixel)
    : 1;
  // 1. Define Target Metric Grid
  // Resolution is output pixels; meters-per-pixel controls world coverage.
  const width = gridW;
  const height = gridH;

  onProgress?.("Calculating metric bounds...");

  const fetchBounds = targetBounds
    ? {
        north: Number(targetBounds.north),
        south: Number(targetBounds.south),
        ...continuousLngRange(targetBounds.west, targetBounds.east),
      }
    : computeMetricFetchBounds(
        normalizedCenter,
        width * effectiveMetersPerPixel,
        height * effectiveMetersPerPixel,
        // (a turned area: one map in tile mode, refs/output/rotation-plan.md)
        Number(generationOptions?.angle) || 0,
      );

  // the footprint as lat/lng boxes (a margin of FOOTPRINT_MARGIN_PX round each tile, so a source tile is skipped only
  // when it is clearly outside): whatever lies wholly outside every box is skipped or fetched coarse
  if (fp) {
    const FOOTPRINT_MARGIN_PX = 16;
    const latPx = (fetchBounds.north - fetchBounds.south) / height; const lngPx = (fetchBounds.east - fetchBounds.west) / width;
    footprintBoxes = shapeBoxes(fp).map(([x, y, w, h]) => ({
      north: fetchBounds.north - (y - FOOTPRINT_MARGIN_PX) * latPx, south: fetchBounds.north - (y + h + FOOTPRINT_MARGIN_PX) * latPx,
      west: fetchBounds.west + (x - FOOTPRINT_MARGIN_PX) * lngPx, east: fetchBounds.west + (x + w + FOOTPRINT_MARGIN_PX) * lngPx,
    }));
    const outside = (box) => !footprintBoxes.some((b) => box.west < b.east && box.east > b.west && box.south < b.north && box.north > b.south);
    skipBox = backgroundSkip ? (box) => outside(box) || backgroundSkip(box) : outside;
    let px = 0; for (const r of shapeRows(fp, height, width)) if (r) for (const [a, b] of r) px += b - a;
    console.log(`[Footprint] ${shapeOf(fp).runs ? 'a corridor' : `${shapeOf(fp).rects.length} tile(s)`} on a ${width}×${height} grid: ${px} px (${Math.round((100 * px) / (width * height))}% of the grid); data outside it skipped or fetched coarse.`);
  }

  const { zoom: satelliteZoom, texturePx: satelliteTexturePx } = pickSatelliteTexture(
    fetchBounds,
    effectiveMetersPerPixel,
    Math.max(width, height),
    height > width,
  );

  // 2. Try GPXZ / USGS
  let rawData = null;
  let rawDataSourceType = null;
  let usgsFallback = false;
  let kron86Fallback = false;
  let kron86FallbackReason = null;
  let kron86Sheets = null;
  let shouldSmooth = false;
  let gpxzChunkFailures = false;
  let sourceGeoTiffs = undefined;

  // Each source's attempt, tried in order until one has data: the chosen source, then the fallback
  // (elevationFallback.js); the global 30 m backs whatever is left.
  const trySource = {};
  // (with a key, or from a level's saved GPXZ downloads: sourceWording.js gpxzUsable)
  trySource.gpxz = async (chosen) => {
  // (as a fallback: only with a key)
  if (gpxzUsable(true, gpxzApiKey) && (chosen || !!gpxzApiKey)) {
    onProgress?.(`${fetchWord()} high-res GPXZ elevation data...`);
    const gpxzResult = await fetchGPXZRaw(fetchBounds, gpxzApiKey, onProgress, signal, { skipBox });
    if (gpxzResult) {
      rawData = gpxzResult.data;
      rawDataSourceType = "geotiff";
      shouldSmooth = gpxzResult.smooth;
      gpxzChunkFailures = !!gpxzResult.hadChunkFailures;
      if (keepSourceGeoTiffs) {
        sourceGeoTiffs = {
          arrayBuffers: gpxzResult.rawArrayBuffers,
          source: "gpxz",
        };
      }
    }
  }
  };

  // Mapterhorn: free lidar tiles where a national model exists (deeper than z12); the standard 30 m fills the rest.
  let mapterhornInfo = null;
  trySource.mapterhorn = async () => {
  if (!rawData && !flat) {
    try {
      const mh = await fetchMapterhornRaw(fetchBounds, {
        metersPerPixel: effectiveMetersPerPixel, onProgress, signal,
        // (background areas: tiles wholly inside them from 3 zooms up, the same lidar coarser)
        ...(skipBox ? { coarseTile: (z, x, y) => skipBox(tileLatLngBox(z, x, y)) } : {}),
      });
      if (mh?.tiles?.length) {
        rawData = { tiles: mh.tiles };
        rawDataSourceType = 'grid';
        mapterhornInfo = { zoom: mh.zoom, lidarFraction: mh.lidarFraction, metersPerPixel: mh.metersPerPixel };
        // (coarse national models, e.g. the US 10 m layer at z13-z14: smoothed like GPXZ's coarse datasets)
        shouldSmooth = mh.metersPerPixel > 4;
        console.info(`[Mapterhorn] z${mh.zoom} (~${mh.metersPerPixel.toFixed(1)} m), lidar on ${Math.round(mh.lidarFraction * 100)}% of ${mh.tilesFetched} tiles${mh.coarseTiles ? ` (${mh.coarseTiles} in background areas, coarser)` : ''}.`);
      } else {
        mapterhornInfo = { zoom: 12, lidarFraction: 0, fallbackReason: 'no_lidar' };
        onProgress?.('Mapterhorn has no lidar here. Using the global 30 m elevation...');
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      console.warn('[Mapterhorn] Request failed, falling back to the standard 30 m:', error);
      mapterhornInfo = { fallbackReason: 'request_failed' };
      onProgress?.('Mapterhorn did not answer. Using the global 30 m elevation...');
    }
  }
  };

  trySource.kron86 = async () => {
  if (!rawData) {
    if (!isWithinKron86Coverage(fetchBounds)) {
      kron86Fallback = true;
      kron86FallbackReason = 'outside_poland';
      onProgress?.('NMT EVRF2007 covers Poland only. Falling back to global elevation tiles...');
    } else {
      onProgress?.('Fetching NMT EVRF2007 elevation index (Poland)...');
      try {
        const kron86Result = await fetchKron86GridForBounds(fetchBounds, { onProgress, signal });
        if (kron86Result?.gridMeta?.gridTiles?.length) {
          rawData = {
            tiles: kron86Result.gridMeta.gridTiles,
          };
          kron86Sheets = kron86Result.sheets || null;
          rawDataSourceType = 'grid';
        } else {
          kron86Fallback = true;
          kron86FallbackReason = kron86Result?.fallbackReason || 'unavailable';
          onProgress?.('NMT EVRF2007 data was unavailable for this area. Falling back to global elevation tiles...');
        }
      } catch (error) {
        console.warn('[NMT-EVRF2007] Failed to load NMT EVRF2007 elevation data:', error);
        kron86Fallback = true;
        kron86FallbackReason = 'request_failed';
        onProgress?.('NMT EVRF2007 request failed. Falling back to global elevation tiles...');
      }
    }
  }
  };

  const isCONUS =
    fetchBounds.north < 50 &&
    fetchBounds.south > 24 &&
    fetchBounds.west > -125 &&
    fetchBounds.east < -66;
  const isAlaska =
    fetchBounds.north < 72 &&
    fetchBounds.south > 50 &&
    fetchBounds.west > -170 &&
    fetchBounds.east < -129;
  const isHawaii =
    fetchBounds.north < 23 &&
    fetchBounds.south > 18 &&
    fetchBounds.west > -161 &&
    fetchBounds.east < -154;

  trySource.usgs = async () => {
  if (!rawData && (isCONUS || isAlaska || isHawaii)) {
    const usgsResult = await fetchUSGSRaw(fetchBounds, onProgress, signal, { metersPerPixel: effectiveMetersPerPixel });
    if (usgsResult) {
      rawData = usgsResult.data;
      if (keepSourceGeoTiffs) {
        sourceGeoTiffs = {
          arrayBuffers: usgsResult.rawArrayBuffers,
          source: "usgs",
        };
      }
    } else {
      usgsFallback = true;
      console.warn(
        "[USGS] Failed to fetch raw data, falling back to global tiles.",
      );
    }
  }
  };

  // (flat ground asks nobody)
  const chosenCount = flat ? 0 : elevationTryOrder({ useGPXZ, useMapterhorn, useKRON86, useUSGS }).length;
  const tryOrder = flat ? [] : elevationTryOrder({ useGPXZ, useMapterhorn, useKRON86, useUSGS, fallbackSource });
  let elevationFallbackUsed = null;
  for (let i = 0; i < tryOrder.length && !rawData; i++) {
    await trySource[tryOrder[i]](i < chosenCount);
    if (rawData && i >= chosenCount) elevationFallbackUsed = tryOrder[i];
  }

  // 3. Prepare Samplers
  let heightSampler = null;
  let colorSampler = null;

  // We always need global tiles for Satellite Texture, and as fallback for Height
  onProgress?.(`${fetchWord()} global tiles...`);

  // Calculate tile range covering the fetchBounds for Terrain (Z15)
  const terrainZoom = terrainZoomForBounds(fetchBounds);
  const nw = project(fetchBounds.north, fetchBounds.west, terrainZoom);
  const se = project(fetchBounds.south, fetchBounds.east, terrainZoom);

  const minTileX = Math.floor(nw.x / TILE_SIZE);
  const minTileY = Math.floor(nw.y / TILE_SIZE);
  const maxTileX = Math.floor(se.x / TILE_SIZE);
  const maxTileY = Math.floor(se.y / TILE_SIZE);

  // Calculate tile range covering the fetchBounds for Satellite
  const satNw = project(fetchBounds.north, fetchBounds.west, satelliteZoom);
  const satSe = project(fetchBounds.south, fetchBounds.east, satelliteZoom);

  const satMinTileX = Math.floor(satNw.x / TILE_SIZE);
  const satMinTileY = Math.floor(satNw.y / TILE_SIZE);
  const satMaxTileX = Math.floor(satSe.x / TILE_SIZE);
  const satMaxTileY = Math.floor(satSe.y / TILE_SIZE);

  // Create canvases to hold the stitched tiles
  const tileCountX = maxTileX - minTileX + 1;
  const tileCountY = maxTileY - minTileY + 1;
  const canvasWidth = tileCountX * TILE_SIZE;
  const canvasHeight = tileCountY * TILE_SIZE;

  const satTileCountX = satMaxTileX - satMinTileX + 1;
  const satTileCountY = satMaxTileY - satMinTileY + 1;
  const satCanvasWidth = satTileCountX * TILE_SIZE;
  const satCanvasHeight = satTileCountY * TILE_SIZE;

  const terrainCanvas = document.createElement("canvas");
  terrainCanvas.width = canvasWidth;
  terrainCanvas.height = canvasHeight;
  const tCtx = terrainCanvas.getContext("2d", { willReadFrequently: true });

  if (!tCtx) throw new Error("Failed to create terrain canvas context");

  // Build satellite pixel data into a CPU-side buffer rather than a GPU-backed
  // canvas. A large canvas (e.g. 18432x18176 at 16k) can have its GPU backing
  // store silently zeroed under memory pressure, causing getImageData to return
  // all-transparent pixels even when every tile loaded successfully.
  // Using a plain Uint8ClampedArray eliminates the GPU round-trip entirely and
  // halves peak memory (no separate getImageData copy needed).
  const satBuffer = new Uint8ClampedArray(satCanvasWidth * satCanvasHeight * 4);
  // Default alpha=255 so any gap (missed tile) reads as opaque rather than transparent
  const satBuffer32 = new Uint32Array(satBuffer.buffer);
  satBuffer32.fill(0xFF000000); // little-endian RGBA: (0,0,0,255) opaque black

  // Reuse a single 256×256 scratch canvas to extract each satellite tile's pixels.
  // JS is single-threaded so concurrent pMap callbacks never actually overlap;
  // clearing+drawing+reading is always atomic within one event-loop turn.
  const tempSatCanvas = document.createElement("canvas");
  tempSatCanvas.width = TILE_SIZE;
  tempSatCanvas.height = TILE_SIZE;
  const tempSatCtx = tempSatCanvas.getContext("2d", { willReadFrequently: true });
  if (!tempSatCtx) throw new Error("Failed to create satellite scratch canvas context");
  const satAncestorCache = new Map();

  // Fetch tiles

  const requests = [];

  // Terrain Requests
  // Always fetch global tiles to serve as fallback for holes in high-res data.
  // Flat mode skips elevation entirely, so no terrain tiles are needed.
  if (!flat && (!sourceGeoTiffs || sourceGeoTiffs.source !== "gpxz" || gpxzChunkFailures)) {
    for (let tx = minTileX; tx <= maxTileX; tx++) {
      for (let ty = minTileY; ty <= maxTileY; ty++) {
        requests.push({ tx, ty, type: "terrain" });
      }
    }
  }

  // Satellite Requests
  for (let tx = satMinTileX; tx <= satMaxTileX; tx++) {
    for (let ty = satMinTileY; ty <= satMaxTileY; ty++) {
      requests.push({ tx, ty, type: "satellite" });
    }
  }

  onProgress?.(
    (replayingSources()
      ? `Reading ${requests.filter((r) => r.type === "terrain").length} saved terrain and ${requests.filter((r) => r.type === "satellite").length} satellite tiles...`
      : `Downloading ${requests.filter((r) => r.type === "terrain").length} terrain and ${requests.filter((r) => r.type === "satellite").length} satellite tiles (${Math.max(1, Number(globalTileConcurrency || 20))}x concurrent)...`),
  );

  let completed = 0;
  let terrainTilesRequested = 0;
  let terrainTilesSucceeded = 0;
  let terrainTilesFailed = 0;
  let satTilesSucceeded = 0;
  let satTilesFailed = 0;
  let satTilesCoarse = 0;
  await pMap(
    requests,
    async ({ tx, ty, type }) => {
      completed++;
      if (completed % 10 === 0 || completed === requests.length) {
        onProgress?.(
          `${replayingSources() ? 'Read saved' : 'Downloaded'} ${completed}/${requests.length} global tiles...`,
        );
      }
      if (type === "terrain") {
        terrainTilesRequested++;
        const drawX = (tx - minTileX) * TILE_SIZE;
        const drawY = (ty - minTileY) * TILE_SIZE;

        const numTiles = Math.pow(2, terrainZoom);
        const wrappedTx = ((tx % numTiles) + numTiles) % numTiles;

        const terrainUrl = `${TILE_API_URL}/${terrainZoom}/${wrappedTx}/${ty}.png`;
        const tImg = await loadTerrariumTile(terrainUrl, signal);
        if (tImg) {
          terrainTilesSucceeded++;
          tCtx.drawImage(tImg, drawX, drawY);
        } else {
          terrainTilesFailed++;
          tCtx.fillStyle = "black";
          tCtx.fillRect(drawX, drawY, TILE_SIZE, TILE_SIZE);
        }
      } else {
        const drawX = (tx - satMinTileX) * TILE_SIZE;
        const drawY = (ty - satMinTileY) * TILE_SIZE;

        // (background areas: a tile wholly inside one comes from 3 zooms up, 1/64 the downloads)
        const coarse = skipBox && skipBox(tileLatLngBox(satelliteZoom, tx, ty)) ? 3 : 0;
        if (coarse) satTilesCoarse++;
        const tilePixels = await loadSatelliteTilePixels(tempSatCtx, satelliteZoom, tx, ty, signal, satAncestorCache, coarse);
        if (tilePixels) {
          satTilesSucceeded++;
          for (let row = 0; row < TILE_SIZE; row++) {
            const srcOff = row * TILE_SIZE * 4;
            const dstOff = ((drawY + row) * satCanvasWidth + drawX) * 4;
            satBuffer.set(tilePixels.subarray(srcOff, srcOff + TILE_SIZE * 4), dstOff);
          }
        } else {
          satTilesFailed++;
          // Fallback: already initialized to opaque black; write dark gray for visibility
          for (let row = 0; row < TILE_SIZE; row++) {
            const dstOff = ((drawY + row) * satCanvasWidth + drawX) * 4;
            for (let col = 0; col < TILE_SIZE; col++) {
              satBuffer[dstOff + col * 4]     = 0x1a;
              satBuffer[dstOff + col * 4 + 1] = 0x1a;
              satBuffer[dstOff + col * 4 + 2] = 0x1a;
              // alpha already 255 from initialization
            }
          }
        }
      }
    },
    Math.max(1, Number(globalTileConcurrency || 20)),
    signal,
  );
  console.log(`[Sat Tiles] ${satTilesSucceeded} ok / ${satTilesFailed} failed${satTilesCoarse ? ` (${satTilesCoarse} in background areas, from 3 zooms up)` : ''} — canvas ${satCanvasWidth}x${satCanvasHeight}`);

  if (!rawData && terrainTilesRequested > 0 && terrainTilesSucceeded === 0) {
    throw new Error(
      `Failed to download elevation terrain tiles (${terrainTilesFailed}/${terrainTilesRequested} failed). Please retry or switch elevation source.`
    );
  }

  await repairTerrariumNoDataTiles({
    ctx: tCtx,
    zoom: terrainZoom,
    minTileX,
    minTileY,
    tileCountX,
    tileCountY,
    signal,
    onProgress,
  });
  await repairTerrariumBlendedTiles({
    ctx: tCtx,
    zoom: terrainZoom,
    minTileX,
    minTileY,
    tileCountX,
    tileCountY,
    signal,
    onProgress,
  });

  // Create Samplers from Canvases
  // Always create the terrain data image so we have a fallback sampler
  const terrainDataImg = tCtx.getImageData(0, 0, canvasWidth, canvasHeight);
  // satDataImg uses the CPU-side buffer directly — no GPU readback needed.
  const satDataImg = { data: satBuffer, width: satCanvasWidth, height: satCanvasHeight };
  {
    const d = satDataImg.data;
    const sample = (px, py) => {
      const idx = (py * satCanvasWidth + px) * 4;
      return `(${d[idx]},${d[idx+1]},${d[idx+2]},${d[idx+3]})`;
    };
    const cx = satCanvasWidth >> 1, cy = satCanvasHeight >> 1;
    console.log(`[Sat Canvas] ${satCanvasWidth}x${satCanvasHeight} — center:${sample(cx,cy)} TL:${sample(0,0)} TR:${sample(satCanvasWidth-1,0)} BL:${sample(0,satCanvasHeight-1)} BR:${sample(satCanvasWidth-1,satCanvasHeight-1)}`);
  }

  // Helper to get pixel from Mercator Canvas
  const getMercatorPixel = (lat, lng, data, zoom, minTx, minTy) => {
    const p = project(lat, lng, zoom);
    const localX = wrapMosaicX(p.x - minTx * TILE_SIZE, zoom, data.width, TILE_SIZE);
    const localY = p.y - minTy * TILE_SIZE;

    const x = Math.floor(localX);
    const y = Math.floor(localY);

    if (x < 0 || x >= data.width || y < 0 || y >= data.height) return null;

    const i = (y * data.width + x) * 4;
    return {
      r: data.data[i],
      g: data.data[i + 1],
      b: data.data[i + 2],
      a: data.data[i + 3],
    };
  };

  if (flat) {
    // Flat mode: no elevation data was fetched — every sample is zero so the
    // resampled grid is perfectly level. Satellite + OSM still flow normally.
    heightSampler = () => 0;
  } else if (terrainDataImg) {
    // Same seam-blended cubic B-spline as the worker (terrariumSampling.js);
    // only used when the worker path is unavailable.
    let terrariumHeights = null;
    heightSampler = (lat, lng) => {
      if (!terrariumHeights) {
        terrariumHeights = decodeTerrariumPixels(terrainDataImg.data, terrainDataImg.width, terrainDataImg.height, NO_DATA_VALUE);
        blendTerrariumTileSeams(terrariumHeights, terrainDataImg.width, terrainDataImg.height, NO_DATA_VALUE);
      }
      const p = project(lat, lng, terrainZoom);
      return sampleTerrariumHeights(
        terrariumHeights,
        terrainDataImg.width,
        terrainDataImg.height,
        wrapMosaicX(p.x - minTileX * TILE_SIZE, terrainZoom, terrainDataImg.width, TILE_SIZE),
        p.y - minTileY * TILE_SIZE,
        NO_DATA_VALUE,
      );
    };
  }

  colorSampler = (lat, lng) => {
    const px = getMercatorPixel(
      lat,
      lng,
      satDataImg,
      satelliteZoom,
      satMinTileX,
      satMinTileY,
    );
    if (!px) return { r: 0, g: 0, b: 0, a: 255 };
    return px;
  };

  // 4. Resample Heightmap to Metric Grid
  signal?.throwIfAborted();
  onProgress?.(`Resampling heightmap to ${effectiveMetersPerPixel}m/px...`);

  // Prepare serializable fallback sampler data for the web worker
  const fallbackSamplerData = terrainDataImg ? {
    pixels: terrainDataImg.data,
    width: terrainDataImg.width,
    height: terrainDataImg.height,
    zoom: terrainZoom,
    minTileX,
    minTileY,
  } : null;

  const imageSamplerData = {
    pixels: satDataImg.data,
    width: satDataImg.width,
    height: satDataImg.height,
    zoom: satelliteZoom,
    minTileX: satMinTileX,
    minTileY: satMinTileY,
  };

  const { heightMap, bounds: finalBounds, canvas: finalSatCanvas, gapFilled: sourceGapPixels = 0 } = await resampleHeightAndImageOffThread(
    {
      type: rawData ? (rawDataSourceType || "geotiff") : "sampler",
      data: rawData || undefined,
      sampler: heightSampler || undefined,
      transferRasters: !!rawData && (rawDataSourceType === "geotiff"),
    },
    colorSampler,
    normalizedCenter,
    width,
    height,
    "bilinear",
    !raw && (shouldSmooth || (!rawData && !flat && globalTerrainSmoothRadius(effectiveMetersPerPixel))),
    fallbackSamplerData,
    // GPXZ is generally hole-free; if GPXZ chunks failed, keep fill enabled.
    !(useGPXZ && rawData && !gpxzChunkFailures),
    imageSamplerData,
    fetchBounds,
    // (the worker's stages, e.g. "Resampling heightmap 42%": a big map's
    // resampling takes minutes and must not look stuck)
    // (one stage for the loading screen: every line starts "Resampling heightmap", generationProgress.js)
    ({ message, percent } = {}) => {
      if (!Number.isFinite(percent)) return;
      const detail = String(message || '').replace(/\.+$/, '');
      onProgress?.(`Resampling heightmap to ${effectiveMetersPerPixel}m/px${detail ? `: ${detail}` : ''} (${Math.floor(percent)}%)`);
    },
    undefined, // expandFilledGaps (defaults to true)
    flat,
    null, // gapFillData
    (height > width ? { width: Math.round(satelliteTexturePx * width / height), height: satelliteTexturePx } : { width: satelliteTexturePx, height: Math.round(satelliteTexturePx * height / width) }),
  );
  // which trees grow here (iNaturalist), asked now, beside the map data and the satellite road widths: another
  // server, at its own pace as before, and needing only the bounds; one after another it added 14 s to a city
  const treeSpeciesEarly = includeTreeSpeciesEarly(finalBounds);
  // (a footprint: the heights outside it stretched from its edge, before anything shapes the ground: what was fetched
  // coarse or not at all there is never drawn, and the steps near the edge see the edge's own heights)
  if (fp) fillOutsideFootprint(heightMap, shapeRows(fp, height, width), height, width);

  // 7. Fetch OSM Data
  let osmFeatures = [];
  let osmRequestInfo = null;
  if (includeOSM) {
    signal?.throwIfAborted();
    onProgress?.(`${fetchWord()} OpenStreetMap data...`);
    osmFeatures = shapeRoads(await fetchOSMData(finalBounds, {
      onStatus: onProgress, signal,
      // (background areas: map tiles wholly inside them skipped, Overpass asked for the kept parts only)
      ...(fp ? { skipBox, keptBoxes: footprintBoxes } : backgroundAt ? { skipBox, keptBoxes: keptBoxes(backgroundAt, backgroundMask.bounds) } : {}),
    }));
    // (Map data > Measure road widths: paved widths read off the satellite picture, before anything is drawn or shaped)
    osmFeatures = await withRegionalWidths(osmFeatures, finalBounds);
    osmFeatures = await withMeasuredWidths(osmFeatures, { onProgress, signal });
    if (backgroundAt) {
      const before = osmFeatures.length;
      osmFeatures = filterFeaturesByBackground(osmFeatures, backgroundAt, backgroundMask.bounds);
      console.log(`[Background areas] ${Math.round(backgroundAt.fraction * 100)}% of the square: ${before - osmFeatures.length} of ${before} map features left out.`);
    }
    osmRequestInfo = getLastOSMRequestInfo() || {
      ...getOSMQueryParameters(finalBounds),
      endpointUsed: null,
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      elementCount: 0,
    };
  }
  // what covers the ground (ESA WorldCover), with the map data
  const landCoverRead = { bounds: finalBounds, width, height, processingMetersPerPixel: effectiveMetersPerPixel };
  await attachLandCover(landCoverRead, { onProgress: (m) => onProgress?.(m), signal });

  // The shaping steps below run in one go on the page's own thread: without a
  // frame between a message and the work, the browser never drew the message
  // (the progress jumped from map data to "Finalizing"). The desktop app's
  // Node runner has no frames to wait for.
  const letProgressPaint = () => (typeof requestAnimationFrame === 'function'
    ? new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
    : Promise.resolve());

  if (raw && !flat) onProgress?.("Raw terrain: the elevation is kept exactly as downloaded (no ground filter, no road smoothing)...");

  // Roads are smoothed and levelled into the terrain. Coarse terrain (global
  // 30 m, coarse GPXZ blurred like it) is lumpy and stair-stepped under roads
  // and gets the full treatment. Fine rasters (GPXZ / USGS / KRON86 at lidar
  // resolution) already hold the real road surface: the roads move sideways
  // onto the cut OSM draws them beside, then a light pass only flattens the
  // road across and takes out noise along it (the full 30 m smoothing cut
  // real crests and filled real sags, carving lines and dips); tracks are
  // left alone.
  // How much of the grid the chosen source had no heights for (filled from the global 30 m). A source that was
  // read but covers little of the map (sheets that failed to download, a survey that stops at a border) is no fine
  // terrain: from SURVEY_MOSTLY_MISSING on, the map is shaped and reported as the 30 m it mostly is. An 8192 map
  // on Poland's survey came out wholly on 30 m with every report line saying the survey (2026-12-18).
  const surveyGap = rawData && !flat ? { filled: sourceGapPixels, total: width * height, share: sourceGapPixels / Math.max(1, width * height) } : null;
  const surveyMostlyMissing = !!surveyGap && surveyGap.share >= SURVEY_MOSTLY_MISSING;
  if (surveyGap) {
    console.log(`[Elevation] ${surveyGap.filled === 0 ? 'The chosen source covers the whole grid' : `${(surveyGap.share * 100).toFixed(1)}% of the grid (${surveyGap.filled} of ${surveyGap.total} points) had no height in the chosen source and was filled from the global 30 m`}${surveyMostlyMissing ? ': most of the map, so it is treated as 30 m terrain (full road smoothing, fine ground detail at export) and reported as such' : ''}.${kron86Sheets ? ` NMT EVRF2007 sheets: ${kron86Sheets.read} of ${kron86Sheets.wanted} read${kron86Sheets.failed.length ? `, failed: ${kron86Sheets.failed.join(', ')}` : ''}${kron86Sheets.yearsUnread.length ? `; index years that could not be read: ${kron86Sheets.yearsUnread.join(', ')}` : ''}.` : ''}`);
    if (surveyGapWorthTelling({ surveyGap, kron86Sheets })) onProgress?.(`Elevation: ${(surveyGap.share * 100).toFixed(0)}% of the map had no heights in the chosen source and was filled from the global 30 m`);
  }
  const fineRaster = !!rawData && !shouldSmooth && !surveyMostlyMissing;
  // The global 30 m is a radar surface model in most of the world: dense districts stand on their rooftops.
  // Buildings, woods and viaduct decks come out first, so the creeks, roads and bridges below sit on ground.
  let groundFilterInfo = null;
  // (also a lidar source that only had coarse data here, smoothed as 30 m:
  // the filter itself leaves bare-earth data alone)
  if (!flat && !raw && (!rawData || shouldSmooth) && groundFilter && osmFeatures.length > 0) {
    onProgress?.("Finding the ground under buildings and trees (GEDTM30 bare-earth model, Copernicus GLO-30)...");
    try {
      groundFilterInfo = await removeSurfaceObjects({ heightMap, width, height, bounds: finalBounds, metersPerPixel: effectiveMetersPerPixel, osmFeatures, fetchGedtm: fetchGedtmGrid, fetchCopernicus: fetchCopernicusGrid, signal });
      if (groundFilterInfo.applied) console.info(`[Terrain] Ground under buildings: ${(groundFilterInfo.share * 100).toFixed(0)}% of the area lowered, mean ${groundFilterInfo.meanCut.toFixed(1)} m, up to ${groundFilterInfo.maxCut.toFixed(1)} m (rooftop signal ${groundFilterInfo.dsmSlope.toFixed(2)}).`);
      else console.info(`[Terrain] Ground filter skipped: ${groundFilterInfo.reason}${Number.isFinite(groundFilterInfo.dsmSlope) ? ` (rooftop signal ${groundFilterInfo.dsmSlope.toFixed(2)})` : ''}.`);
    } catch (error) {
      if (signal?.aborted) throw error;
      console.warn('[Terrain] Ground filter failed; the elevation is used as downloaded:', error);
      groundFilterInfo = { applied: false, reason: 'error' };
    }
  }
  // The global 30 m data reads tree tops along wooded rivers and creeks (a
  // ridge where the water is): river water is brought down to its banks
  // first, so roads, the preview and the export's water all see the valley.
  if (!flat && !raw && !rawData && lowerWater && osmFeatures.length > 0) {
    onProgress?.("Bringing river water down to its banks (the 30 m data reads the tree tops along it)...");
    await letProgressPaint();
    const lowered = lowerRaisedWater(heightMap, width, height, finalBounds, osmFeatures, effectiveMetersPerPixel);
    if (lowered.cells) console.info(`[Terrain] Water brought down to its banks: ${lowered.cells} cells, up to ${lowered.maxDrop.toFixed(1)} m.`);
  }
  // No smoothing areas (the Location step's No smoothing tool): the heights
  // there before the roads are smoothed in, put back after (eased in at the
  // edges); the rest of the map is smoothed as usual
  const rawAreas = !flat && !raw && smoothRoads && osmFeatures.length > 0 && backgroundMask
    ? rawWeightLookup(backgroundMask, { n: 1024, metersAcross: longSide * (Number(processingMetersPerPixel) || 1) })
    : null;
  const beforeRoads = rawAreas ? heightMap.slice() : null;
  if (!flat && !raw && smoothRoads && osmFeatures.length > 0) {
    if (fineRaster) {
      onProgress?.("Aligning roads with the terrain...");
      await letProgressPaint();
      // (first each hillside road's own width, from the bench the survey holds: a road drawn
      // wider than its bench has no level place to be moved to)
      const benches = measureBenchWidths(heightMap, width, height, finalBounds, osmFeatures, effectiveMetersPerPixel);
      osmFeatures = benches.features;
      console.info(`[Roads] Dam crests: ${benches.stats.dams || 0} mapped dam(s); ${(benches.stats.crests || []).length} road(s) of no tagged width running along one${(benches.stats.crests || []).length ? `: ${benches.stats.crests.map((c) => `${c.id} (${c.highway}) ${c.before.toFixed(1)} m -> ${c.road.toFixed(1)} m, ${c.surveyed ? `the crest's level strip ${c.strip.toFixed(1)} m in the survey` : 'no crest in the survey (a ground model without the dam): the usual crest road'} over ${c.sections} section(s)`).join('; ')}` : ' (a road with a width or lane count in the map keeps it)'}.`);
      if (benches.stats.measured) console.info(`[Roads] ${benches.stats.measured} hillside road(s) drawn at their bench's width (median ${benches.stats.medianM.toFixed(1)} m).`);
      osmFeatures = snapRoadsToTerrain(heightMap, width, height, finalBounds, osmFeatures, effectiveMetersPerPixel, isGroundLevelRoad).features;
    }
    const roadCount = osmFeatures.filter((f) => f?.type === 'road').length;
    onProgress?.(`Smoothing ${roadCount} roads into the terrain (level across, smooth along, joined at junctions)...`);
    await letProgressPaint();
    smoothRoadsInHeightmap(heightMap, width, height, finalBounds, osmFeatures, effectiveMetersPerPixel, { skipTracks: fineRaster, fine: fineRaster });
  }
  if (rawAreas) {
    const restored = restoreRawAreas(heightMap, beforeRoads, width, height, finalBounds, backgroundMask.bounds, rawAreas);
    console.info(`[Terrain] No smoothing areas: ${restored.cells} cells kept as downloaded (${restored.eased} eased at the edges).`);
  }

  // (a footprint: the map data kept to it once the roads have shaped the ground, so the previews show what the export
  // builds: roads cut at its edge, buildings by their centre, areas by overlap: services/footprintClip.js)
  if (fp && osmFeatures.length) {
    const { features, stats } = footprintClipper(finalBounds, { width, height, ...shapeOf(fp) }).clip(osmFeatures);
    console.log(`[Footprint] map data kept to the footprint: ${osmFeatures.length} feature(s) in, ${stats.kept} kept whole, ${stats.cut} line(s) cut at its edge into ${stats.pieces} piece(s), ${stats.dropped} outside dropped${stats.buildingsOverEdge ? ` (${stats.buildingsOverEdge} of them building(s) standing partly over the edge)` : ''}.`);
    osmFeatures = features;
  }

  // 6. Calculate Min/Max
  let minHeight = Infinity;
  let maxHeight = -Infinity;
  for (let i = 0; i < heightMap.length; i++) {
    const h = heightMap[i];
    if (h !== NO_DATA_VALUE) {
      if (h < minHeight) minHeight = h;
      if (h > maxHeight) maxHeight = h;
    }
  }
  if (minHeight === Infinity) minHeight = 0;
  if (maxHeight === -Infinity) maxHeight = 0;

  onProgress?.("Finalizing terrain data...");
  const satelliteTextureUrl = await canvasToSatelliteBlobUrl(finalSatCanvas);
  const hybridSatelliteCanvas = keepSatelliteCanvasForHybrid(width) ? finalSatCanvas : null;
  if (!hybridSatelliteCanvas) releaseCanvas(finalSatCanvas);

  const terrainData = {
    heightMap,
    width,
    height,
    ...(fp ? { footprint: fp } : {}),
    ...(tiles?.list?.length > 1 ? { tiles } : {}),
    ...(road?.pts?.length > 1 ? { road } : {}),
    minHeight,
    maxHeight,
    satelliteTextureUrl,
    bounds: finalBounds,
    osmFeatures,
    osmRequestInfo,
    usgsFallback,
    kron86Fallback,
    kron86FallbackReason,
    mapterhornInfo,
    // the fallback source that gave the elevation, when the chosen one had none here (elevationFallback.js)
    elevationFallbackUsed,
    elevationFallbackAsked: tryOrder.length > chosenCount ? tryOrder[tryOrder.length - 1] : null,
    groundFilterInfo,
    // built from the global 30 m, or a source that only had coarse data
    // here (GPXZ / Mapterhorn smoothed as 30 m; no raw or flat): the export
    // may add fine ground detail, and digs what the data can't show (a
    // city underpass's ramps)
    coarseElevation: !flat && !raw && (!rawData || shouldSmooth || surveyMostlyMissing),
    // (how much of the grid the chosen source did not cover, and the Polish survey's sheets read and failed)
    surveyGap,
    ...(kron86Sheets ? { kron86Sheets } : {}),
    // the generation passes asked for (the Terrain choice): the export panel says when they no longer match
    generationEdits: { raw: !!raw, groundFilter: !!groundFilter, lowerWater: !!lowerWater, smoothRoads: !!smoothRoads, rawAreas: !!rawAreas },
    sourceGeoTiffs,
    processingMetersPerPixel: effectiveMetersPerPixel,
    flat,
    raw,
    landCover: landCoverRead.landCover ?? null,
  };

  // what covers the ground (ESA WorldCover), read once with the terrain
  await attachLandCover(terrainData, { onProgress: (m) => onProgress?.(m), signal });
  // which trees grow here, for the export's woods (downloaded now: the export downloads nothing; asked since the
  // bounds were known, above)
  await attachTreeSpecies(terrainData, { onProgress: (m) => onProgress?.(m), early: treeSpeciesEarly });

  if (includeOSM && osmFeatures.length > 0) {
    const options = { Roads: true, baseColor, onProgress };
    // Each texture is painted on this thread and then encoded as a PNG, which takes about as long again
    // (10 s for an 8 km map) and runs on another thread. In the desktop app's own process the next texture
    // is painted while the last one encodes; in a browser tab they stay one after another, where three
    // pictures of that size encoding at once is memory a tab may not have.
    // (... and only up to OVERLAP_ENCODES_MAX_PX a side there too: at 8192 the three pictures and their encoders
    // together were the whole Generate's peak, 8.65 GB against 6.8 GB one at a time (measured,
    // scratch/memprobe/gen_peak.mjs; a 16 GB computer ran out of memory there, report MR-PM849Z))
    const overlapEncodes = typeof window === 'undefined' && longSide <= OVERLAP_ENCODES_MAX_PX;
    const encoding = [];
    // (a picture's canvas the browser could not get the memory for throws InvalidStateError, "The object is in an invalid
    // state", at its first drawing call: said as what it is, out of memory, with what to do (a website Generate at 16384
    // ended on the bare text, report MR-EVAS7R, 2026-11-27))
    const sayCanvasMemory = (work) => work.catch((e) => {
      if (e?.name !== 'InvalidStateError') throw e;
      throw new Error(pictureMemoryError(terrainData.width, terrainData.height, e));
    });
    const afterPainting = async (work0) => { const work = sayCanvasMemory(work0); if (overlapEncodes) encoding.push(work); else await work; };
    // (a big map in the desktop app's own process: a picture's canvas is let go once its PNG exists. The job keeps
    // the PNG and never the canvas (desktop/runner/jobFormat.mjs), and held to the end the three canvases and their
    // PNGs were 3.4 GB of an 8192 map's 8 GB.)
    const dropCanvas = typeof window === 'undefined' && longSide > OVERLAP_ENCODES_MAX_PX;
    const kept = (result) => { if (dropCanvas && result.blob && result.canvas) { releaseCanvas(result.canvas); return null; } return result.canvas; };
    if (generateOSMTextureAsset) {
      onProgress?.("Generating OSM texture...");
      await afterPainting(generateOSMTexture(terrainData, options).then((osmResult) => {
        terrainData.osmTextureUrl = osmResult.url;
        terrainData.osmTextureCanvas = kept(osmResult);
        terrainData.osmTextureBlob = osmResult.blob || null;
      }));
    }

    if (generateHybridTextureAsset) {
      onProgress?.("Generating Hybrid texture...");
      await afterPainting(generateHybridTexture(
        terrainData,
        { ...options, satelliteCanvas: hybridSatelliteCanvas },
      ).then((hybridResult) => {
        terrainData.hybridTextureUrl = hybridResult.url;
        terrainData.hybridTextureCanvas = kept(hybridResult);
        terrainData.hybridTextureBlob = hybridResult.blob || null;
      }));
    }

    if (generateGameTextureAsset) {
      onProgress?.("Generating game map texture...");
      await afterPainting(generateGameTexture(terrainData, { ...options, satelliteCanvas: hybridSatelliteCanvas }).then((gameResult) => {
        terrainData.gameTextureUrl = gameResult.url;
        terrainData.gameTextureCanvas = kept(gameResult);
        terrainData.gameTextureBlob = gameResult.blob || null;
      }));
    }
    // (all of them done before the satellite picture they read is let go; the first failure is the error)
    const failed = (await Promise.allSettled(encoding)).find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;

  }

  releaseCanvas(hybridSatelliteCanvas);
  // (the export leaves objects out of the same areas)
  if (backgroundMask) terrainData.backgroundMask = backgroundMask;
  return terrainData;
};

/**
 * Generate terrain data from a user-uploaded raster/grid elevation file instead of fetching
 * elevation from GPXZ/USGS/Terrarium.
 *
 * Legacy compatibility API: prefer loadTerrainFromUploadedElevation() for new
 * code so callers do not need format-specific naming.
 *
 * Satellite tiles are still fetched normally from the network using the
 * coordinates, so OSM overlays and textures work exactly as in the normal flow.
 *
 * @param {object} uploadedRasterData - Parsed result from parseRasterOrGridElevationFile()
 * @param {object} center      - { lat, lng } — from file metadata or user input
 * @param {number} resolution  - Output size in pixels (= metres at 1m/px)
 * @param {boolean} includeOSM
 * @param {Function} onProgress
 * @param {AbortSignal} signal
 * @param {object} generationOptions
 */
export const loadTerrainFromTif = async (
  uploadedRasterData,
  center,
  resolution,
  includeOSM = false,
  onProgress,
  signal,
  generationOptions = {},
) => {
  if (uploadedRasterData?.isLikelyElevation === false) {
    throw new Error(uploadedRasterData.elevationValidationMessage || '[BYOD] Uploaded GeoTIFF is not a valid elevation raster.');
  }
  // (an ASC grid with no location: at its real size, its middle on the map's centre: ascLoader.js)
  uploadedRasterData = placeAscAtCenter(uploadedRasterData, center);
  if (uploadedRasterData.placedAtCenter) console.info(`[BYOD] ASC grid with no location placed at its real size (${uploadedRasterData.nativeWidth} x ${uploadedRasterData.nativeHeight} m) on the map's centre.`);
  if (!uploadedRasterData.bounds && !uploadedRasterData.raster) {
    throw new Error('These files have no location MapNG can read, and more than one file cannot be fitted to the map. Choose their coordinate system in the upload card, or upload one file.');
  }

  const {
    generateOSMTextureAsset = true,
    generateHybridTextureAsset = true,
    generateGameTextureAsset = true,
    globalTileConcurrency = 20,
    elevationUnitOverride = 'auto',
    processingMetersPerPixel = 1,
    targetBounds = null,
    preferNativeCoverage = true,
    gapFillSource = GAP_FILL_STANDARD,
    gpxzApiKey = '',
    layerOrder = null,
    raw = false,
  } = generationOptions || {};

  const effectiveMetersPerPixel = Number.isFinite(Number(processingMetersPerPixel)) && Number(processingMetersPerPixel) > 0
    ? Number(processingMetersPerPixel)
    : 1;
  const normalizedCenter = { lat: center.lat, lng: normalizeLng(center.lng) };
  const emitProgress = (update) => onProgress?.(update);

  // No-data masking: whatever parsing worked out (GDAL_NODATA tag or a detected
  // fill value), unless the user overrode it in the upload card. NODATA_FALLBACK
  // stands in for "mask nothing" — no real DEM holds -99999.
  const resolvedNoData = resolveNoDataValue(
    uploadedRasterData.noDataDetection,
    uploadedRasterData.noDataOverride ?? NODATA_AUTO,
  );
  const effectiveNoData = Number.isFinite(resolvedNoData) ? resolvedNoData : NODATA_FALLBACK;
  const noDataOverridden = !!uploadedRasterData.noDataOverride
    && uploadedRasterData.noDataOverride !== NODATA_AUTO;
  if (uploadedRasterData.noDataDetection?.source || uploadedRasterData.noDataOverride) {
    console.info(`[BYOD] No-data value in use: ${effectiveNoData === NODATA_FALLBACK ? 'none' : effectiveNoData} (override: ${uploadedRasterData.noDataOverride ?? NODATA_AUTO}, detected: ${uploadedRasterData.noDataDetection?.value ?? 'none'}).`);
  }

  // ── Layer priority stack ──────────────────────────────────────────────────
  // An upload of several surveys resolves to several layers; the first supplies
  // everything it has, each next one fills what is still empty, and the gap-fill
  // source below backs up whatever no layer reached. Every handover is
  // seam-blended in the worker.
  const orderedLayers = applyLayerOrder(uploadedRasterData.layers || [], layerOrder);
  const rasterEntries = uploadedRasterData.images
    || [{ image: uploadedRasterData.image, raster: uploadedRasterData.raster, noData: uploadedRasterData.noData }];
  const layeredImages = assignLayerIndices(rasterEntries, orderedLayers).map((entry) => ({
    ...entry,
    // A manual override replaces every layer's value; otherwise each layer keeps
    // the fill value its own tiles agreed on.
    noData: noDataOverridden || !Number.isFinite(entry.noData) ? effectiveNoData : entry.noData,
  }));
  if (orderedLayers.length > 1) {
    console.info(`[BYOD] Elevation layer priority: ${orderedLayers.map((l, i) => `${i + 1}. ${l.label}`).join(', ')}`);
  }
  let width;
  let height;
  let fetchBounds;
  const hasTargetBounds = targetBounds && ['north', 'south', 'east', 'west'].every((key) => Number.isFinite(Number(targetBounds[key])));

  emitProgress('Calculating metric bounds...');

  if (hasTargetBounds) {
    width = resolution;
    height = resolution;
    fetchBounds = {
      north: Number(targetBounds.north),
      south: Number(targetBounds.south),
      ...continuousLngRange(targetBounds.west, targetBounds.east),
    };
  } else if (preferNativeCoverage && uploadedRasterData.bounds && uploadedRasterData.nativeWidth && uploadedRasterData.nativeHeight) {
    ({ width, height } = scaleNativeDimsToProcessingMpp(uploadedRasterData.nativeWidth, uploadedRasterData.nativeHeight, effectiveMetersPerPixel));
    fetchBounds = {
      north: uploadedRasterData.bounds.north,
      south: uploadedRasterData.bounds.south,
      ...continuousLngRange(uploadedRasterData.bounds.west, uploadedRasterData.bounds.east),
    };
  } else {
    width = resolution;
    height = resolution;
    fetchBounds = computeMetricFetchBounds(
      normalizedCenter,
      width * effectiveMetersPerPixel,
      height * effectiveMetersPerPixel,
    );
  }

  // ── Satellite tiles (same as fetchTerrainData, no terrain tiles needed) ────
  // CPU-side mosaic: a tileCount-sized canvas goes blank on Chromium at fine
  // processing resolutions (see fetchSatelliteMosaic).
  const { zoom: satelliteZoom, texturePx: satelliteTexturePx } = pickSatelliteTexture(
    fetchBounds,
    effectiveMetersPerPixel,
    Math.max(width, height),
    height > width,
  );
  emitProgress({
    status: 'Downloading satellite tiles...',
    percent: 0,
  });
  const { satDataImg, satMinTileX, satMinTileY } = await fetchSatelliteMosaic(
    fetchBounds,
    satelliteZoom,
    signal,
    (completed, total) => emitProgress({
      status: `Downloading ${total} satellite tiles...`,
      percent: (completed / Math.max(1, total)) * 100,
      detail: `${completed}/${total} tiles`,
    }),
    globalTileConcurrency,
  );
  const colorSampler = (lat, lng) => {
    const p = project(lat, lng, satelliteZoom);
    const localX = p.x - satMinTileX * TILE_SIZE;
    const localY = p.y - satMinTileY * TILE_SIZE;
    const x = Math.floor(localX);
    const y = Math.floor(localY);
    if (x < 0 || x >= satDataImg.width || y < 0 || y >= satDataImg.height)
      return { r: 0, g: 0, b: 0, a: 255 };
    const i = (y * satDataImg.width + x) * 4;
    return { r: satDataImg.data[i], g: satDataImg.data[i+1], b: satDataImg.data[i+2], a: satDataImg.data[i+3] };
  };

  // ── Resample TIF heightmap to metric grid ───────────────────────────────────
  signal?.throwIfAborted();
  console.info(`[BYOD] Resampling ${uploadedRasterData.gridTiles?.length || uploadedRasterData.images?.length || 1} uploaded tile(s) to ${width}x${height}.`);
  emitProgress({ status: 'Mapping uploaded elevation to the output grid...', percent: 0 });

  let heightMap, finalBounds;
  let finalSatCanvas = null;

  if (uploadedRasterData.bounds) {
    // Known CRS — use geographic coordinate mapping through the worker
    const imageSamplerData = {
      pixels: satDataImg.data,
      width: satDataImg.width,
      height: satDataImg.height,
      zoom: satelliteZoom,
      minTileX: satMinTileX,
      minTileY: satMinTileY,
    };
    const source = uploadedRasterData.sourceType === 'grid'
      ? { type: 'grid', data: { tiles: assignLayerIndices(uploadedRasterData.gridTiles || [], orderedLayers) } }
      : { type: 'geotiff', data: layeredImages };
    const skipGapExpansion = String(uploadedRasterData.sourceFormat || '').toLowerCase() === 'gml-zip';
    const { fallbackData, gapFillData } = await fetchGapFillSource({
      gapFillSource,
      bounds: fetchBounds,
      gpxzApiKey,
      signal,
      emitProgress,
      globalTileConcurrency,
    });
    const result = await resampleHeightAndImageOffThread(
      source,
      colorSampler,
      normalizedCenter,
      width,
      height,
      'bilinear',
      false,
      fallbackData,
      true,
      imageSamplerData,
      fetchBounds,
      (progress) => emitProgress({
        status: progress.message || 'Mapping uploaded elevation to the output grid...',
        percent: Number.isFinite(progress.percent) ? progress.percent : null,
        detail: Number.isFinite(progress.current) && Number.isFinite(progress.total)
          ? `${progress.current}/${progress.total}`
          : null,
        stage: progress.stage || null,
      }),
      !skipGapExpansion,
      false,
      gapFillData,
      (height > width ? { width: Math.round(satelliteTexturePx * width / height), height: satelliteTexturePx } : { width: satelliteTexturePx, height: Math.round(satelliteTexturePx * height / width) }),
    );
    heightMap = result.heightMap;
    finalBounds = result.bounds;
    finalSatCanvas = result.canvas;
  } else {
    // Unknown/user-defined CRS — stretch TIF directly to output grid via bilinear scaling.
    // The user has positioned the map on the correct location, so we fill the selected area
    // with the TIF data regardless of coordinate metadata.
    const srcW = uploadedRasterData.sourceWidth;
    const srcH = uploadedRasterData.sourceHeight;
    const noDataVal = effectiveNoData;
    heightMap = new Float32Array(width * height);

    for (let oy = 0; oy < height; oy++) {
      for (let ox = 0; ox < width; ox++) {
        const sx = (ox / (width - 1)) * (srcW - 1);
        const sy = (oy / (height - 1)) * (srcH - 1);
        const x0 = Math.floor(sx);
        const y0 = Math.floor(sy);
        const x1 = Math.min(srcW - 1, x0 + 1);
        const y1 = Math.min(srcH - 1, y0 + 1);
        const tx = sx - x0;
        const ty = sy - y0;
        const h00 = uploadedRasterData.raster[y0 * srcW + x0];
        const h10 = uploadedRasterData.raster[y0 * srcW + x1];
        const h01 = uploadedRasterData.raster[y1 * srcW + x0];
        const h11 = uploadedRasterData.raster[y1 * srcW + x1];
        const anyNoData = [h00, h10, h01, h11].some(
          h => h === noDataVal || !Number.isFinite(h)
        );
        // (holes as the app's own no-data, filled below: the file's own value
        // (-9999) stayed in the heights as ground 10 km down)
        heightMap[oy * width + ox] = anyNoData
          ? NO_DATA_VALUE
          : h00 * (1-tx) * (1-ty) + h10 * tx * (1-ty) + h01 * (1-tx) * ty + h11 * tx * ty;
      }
    }
    fillFittedNoData(heightMap, width, height);
    finalBounds = fetchBounds;
  }

  const elevationUnit = resolveElevationUnitScale(uploadedRasterData, elevationUnitOverride);
  convertHeightMapToMeters(heightMap, elevationUnit.scale);

  // ── Resample satellite texture ───────────────────────────────────────────────
  if (!finalSatCanvas) {
    signal?.throwIfAborted();
    emitProgress({ status: 'Resampling satellite texture...', percent: null, detail: null });
    const imageSamplerData = {
      pixels: satDataImg.data,
      width: satDataImg.width,
      height: satDataImg.height,
      zoom: satelliteZoom,
      minTileX: satMinTileX,
      minTileY: satMinTileY,
    };
    finalSatCanvas = await resampleImageOffThread(
      { sampler: colorSampler },
      normalizedCenter,
      width,
      height,
      imageSamplerData,
      fetchBounds,
      (height > width ? { width: Math.round(satelliteTexturePx * width / height), height: satelliteTexturePx } : { width: satelliteTexturePx, height: Math.round(satelliteTexturePx * height / width) }),
    );
  }

  // ── OSM ──────────────────────────────────────────────────────────────────────
  let osmFeatures = [];
  let osmRequestInfo = null;
  if (includeOSM) {
    signal?.throwIfAborted();
    emitProgress('Fetching OpenStreetMap data...');
    osmFeatures = shapeRoads(await fetchOSMData(finalBounds, { onStatus: emitProgress, signal }));
    osmFeatures = await withRegionalWidths(osmFeatures, finalBounds);
    osmFeatures = await withMeasuredWidths(osmFeatures, { onProgress: emitProgress, signal });
    osmRequestInfo = getLastOSMRequestInfo() || {
      ...getOSMQueryParameters(finalBounds),
      endpointUsed: null,
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      elementCount: 0,
    };
  }

  // ── Min/Max ──────────────────────────────────────────────────────────────────
  let minHeight = Infinity;
  let maxHeight = -Infinity;
  for (let i = 0; i < heightMap.length; i++) {
    const h = heightMap[i];
    if (h !== NO_DATA_VALUE) {
      if (h < minHeight) minHeight = h;
      if (h > maxHeight) maxHeight = h;
    }
  }
  if (minHeight === Infinity)  minHeight = 0;
  if (maxHeight === -Infinity) maxHeight = 0;

  emitProgress('Finalizing terrain data...');
  const satelliteTextureUrl = await canvasToSatelliteBlobUrl(finalSatCanvas);
  const hybridSatelliteCanvas = keepSatelliteCanvasForHybrid(width) ? finalSatCanvas : null;
  if (!hybridSatelliteCanvas) releaseCanvas(finalSatCanvas);

  const terrainData = {
    heightMap, width, height, minHeight, maxHeight,
    satelliteTextureUrl,
    bounds: finalBounds,
    osmFeatures, osmRequestInfo,
    usgsFallback: false,
    sourceGeoTiffs: undefined,
    // Custom upload exports default to full processed dimensions.
    exportCropSize: null,
    elevationUnitApplied: {
      selected: elevationUnitOverride,
      detected: uploadedRasterData.verticalUnitDetected || 'unknown',
      detectionSource: uploadedRasterData.verticalUnitDetectionSource || null,
      scaleToMeters: elevationUnit.scale,
      source: elevationUnit.source,
    },
    processingMetersPerPixel: effectiveMetersPerPixel,
    raw,
  };

  // what covers the ground (ESA WorldCover), read once with the terrain
  await attachLandCover(terrainData, { onProgress: (m) => onProgress?.(m), signal });
  // which trees grow here, for the export's woods (downloaded now: the export downloads nothing)
  await attachTreeSpecies(terrainData, { onProgress: (m) => onProgress?.(m) });

  if (includeOSM && osmFeatures.length > 0) {
    const options = { Roads: true, onProgress };
    if (generateOSMTextureAsset) {
      onProgress?.('Generating OSM texture...');
      const osmResult = await generateOSMTexture(terrainData, options);
      terrainData.osmTextureUrl    = osmResult.url;
      terrainData.osmTextureCanvas = osmResult.canvas;
      terrainData.osmTextureBlob   = osmResult.blob || null;
    }
    if (generateHybridTextureAsset) {
      onProgress?.('Generating Hybrid texture...');
      const hybridResult = await generateHybridTexture(terrainData, { ...options, satelliteCanvas: hybridSatelliteCanvas });
      terrainData.hybridTextureUrl    = hybridResult.url;
      terrainData.hybridTextureCanvas = hybridResult.canvas;
      terrainData.hybridTextureBlob   = hybridResult.blob || null;
    }
    if (generateGameTextureAsset) {
      onProgress?.('Generating game map texture...');
      const gameResult = await generateGameTexture(terrainData, { ...options, satelliteCanvas: hybridSatelliteCanvas });
      terrainData.gameTextureUrl    = gameResult.url;
      terrainData.gameTextureCanvas = gameResult.canvas;
      terrainData.gameTextureBlob   = gameResult.blob || null;
    }
  }

  releaseCanvas(hybridSatelliteCanvas);
  return terrainData;
};

// ─── LAZ/LAS terrain loader ───────────────────────────────────────────────────
export const loadTerrainFromLaz = async (
  lazData,
  center,
  resolution,
  includeOSM = false,
  onProgress,
  signal,
  generationOptions = {},
) => {
  const {
    generateOSMTextureAsset      = true,
    generateHybridTextureAsset   = true,
    generateGameTextureAsset = true,
    globalTileConcurrency        = 20,
    elevationUnitOverride        = 'auto',
    processingMetersPerPixel     = 1,
    targetBounds                 = null,
    preferNativeCoverage         = true,
    fillLazEdgeGapsWithGlobalDem = true,
    raw                          = false,
  } = generationOptions || {};

  const effectiveMetersPerPixel = Number.isFinite(Number(processingMetersPerPixel)) && Number(processingMetersPerPixel) > 0
    ? Number(processingMetersPerPixel)
    : 1;
  const normalizedCenter = { lat: center.lat, lng: normalizeLng(center.lng) };

  onProgress?.('Calculating metric bounds...');

  // If the LAZ has known WGS84 bounds + native pixel dimensions, use them
  // directly — this anchors both the heightmap and OSM to the exact same
  // geographic rectangle, eliminating the centre ± resolution/2 approximation
  // error that caused terrain/OSM misalignment for non-metric CRS files.
  // Fall back to the user-selected resolution when precise bounds are missing.
  let width, height, fetchBounds;
  const hasTargetBounds = targetBounds && ['north', 'south', 'east', 'west'].every((key) => Number.isFinite(Number(targetBounds[key])));
  if (hasTargetBounds) {
    width = resolution;
    height = resolution;
    fetchBounds = {
      north: Number(targetBounds.north),
      south: Number(targetBounds.south),
      ...continuousLngRange(targetBounds.west, targetBounds.east),
    };
  } else if (preferNativeCoverage && lazData.bounds && lazData.nativeWidth && lazData.nativeHeight) {
    ({ width, height } = scaleNativeDimsToProcessingMpp(lazData.nativeWidth, lazData.nativeHeight, effectiveMetersPerPixel));
    fetchBounds = {
      north: lazData.bounds.north,
      south: lazData.bounds.south,
      ...continuousLngRange(lazData.bounds.west, lazData.bounds.east),
    };
  } else {
    width  = resolution;
    height = resolution;
    fetchBounds = computeMetricFetchBounds(
      normalizedCenter,
      width * effectiveMetersPerPixel,
      height * effectiveMetersPerPixel,
    );
  }

  // ── Satellite tiles ───────────────────────────────────────────────────────
  // CPU-side mosaic: a tileCount-sized canvas goes blank on Chromium at fine
  // processing resolutions (see fetchSatelliteMosaic).
  const { zoom: satelliteZoom, texturePx: satelliteTexturePx } = pickSatelliteTexture(
    fetchBounds,
    effectiveMetersPerPixel,
    Math.max(width, height),
    height > width,
  );
  onProgress?.(`${fetchWord('Downloading')} satellite tiles...`);
  const { satDataImg, satMinTileX, satMinTileY } = await fetchSatelliteMosaic(
    fetchBounds,
    satelliteZoom,
    signal,
    (completed, total) => onProgress?.(`${replayingSources() ? 'Read saved' : 'Downloaded'} ${completed}/${total} satellite tiles...`),
    globalTileConcurrency,
  );
  const colorSampler = (lat, lng) => {
    const p = project(lat, lng, satelliteZoom);
    const localX = p.x - satMinTileX * TILE_SIZE;
    const localY = p.y - satMinTileY * TILE_SIZE;
    const x = Math.floor(localX);
    const y = Math.floor(localY);
    if (x < 0 || x >= satDataImg.width || y < 0 || y >= satDataImg.height)
      return { r: 0, g: 0, b: 0, a: 255 };
    const i = (y * satDataImg.width + x) * 4;
    return { r: satDataImg.data[i], g: satDataImg.data[i+1], b: satDataImg.data[i+2], a: satDataImg.data[i+3] };
  };

  // ── Rasterize point cloud ─────────────────────────────────────────────────
  signal?.throwIfAborted();
  onProgress?.('Processing point cloud...');
  const rasterCenter = hasTargetBounds
    ? {
        lat: (fetchBounds.north + fetchBounds.south) / 2,
        lng: (fetchBounds.east + fetchBounds.west) / 2,
      }
    : normalizedCenter;

  // Multiple tiles (lazData.tiles) are accumulated into a single output grid
  // inside the worker, so overlapping point clouds merge seamlessly.
  const { heightMap, layers: pointLayers, pointPreview } = await rasterizeLazOffThread(
    lazData,
    rasterCenter,
    width,
    height,
    fetchBounds,
    (current, total, status) => {
      const pct = total > 0 ? Math.round(current / total * 100) : 0;
      onProgress?.(status || `Processing point cloud… ${pct}%`);
    },
    signal,
    { metersPerPixel: effectiveMetersPerPixel },
  );

  const lazUnit = resolveElevationUnitScale(lazData, elevationUnitOverride);
  convertHeightMapToMeters(heightMap, lazUnit.scale);

  if (fillLazEdgeGapsWithGlobalDem) {
    await fillLazNoDataWithGlobalTerrain(
      heightMap,
      width,
      height,
      fetchBounds,
      signal,
      onProgress,
      globalTileConcurrency,
    );
  }

  // ── Resample satellite texture ────────────────────────────────────────────
  signal?.throwIfAborted();
  onProgress?.('Resampling satellite texture...');
  const imageSamplerData = {
    pixels:   satDataImg.data,
    width:    satDataImg.width,
    height:   satDataImg.height,
    zoom:     satelliteZoom,
    minTileX: satMinTileX,
    minTileY: satMinTileY,
  };
  const finalSatCanvas = await resampleImageOffThread(
    { sampler: colorSampler },
    rasterCenter,
    width,
    height,
    imageSamplerData,
    fetchBounds,
    (height > width ? { width: Math.round(satelliteTexturePx * width / height), height: satelliteTexturePx } : { width: satelliteTexturePx, height: Math.round(satelliteTexturePx * height / width) }),
  );

  // ── OSM ───────────────────────────────────────────────────────────────────
  let osmFeatures = [], osmRequestInfo = null;
  if (includeOSM) {
    signal?.throwIfAborted();
    onProgress?.(`${fetchWord()} OpenStreetMap data...`);
    osmFeatures = shapeRoads(await fetchOSMData(fetchBounds, { onStatus: onProgress, signal }));
    osmFeatures = await withRegionalWidths(osmFeatures, fetchBounds);
    osmFeatures = await withMeasuredWidths(osmFeatures, { onProgress, signal });
    osmRequestInfo = getLastOSMRequestInfo() || {
      ...getOSMQueryParameters(fetchBounds),
      endpointUsed: null,
      startedAt:    new Date().toISOString(),
      completedAt:  new Date().toISOString(),
      elementCount: 0,
    };
  }

  // ── Min / Max ─────────────────────────────────────────────────────────────
  let minHeight = Infinity, maxHeight = -Infinity;
  for (let i = 0; i < heightMap.length; i++) {
    const h = heightMap[i];
    if (h !== NO_DATA_VALUE) {
      if (h < minHeight) minHeight = h;
      if (h > maxHeight) maxHeight = h;
    }
  }
  if (minHeight ===  Infinity) minHeight = 0;
  if (maxHeight === -Infinity) maxHeight = 0;

  onProgress?.('Finalizing terrain data...');
  const satelliteTextureUrl = await canvasToSatelliteBlobUrl(finalSatCanvas);
  const hybridSatelliteCanvas = keepSatelliteCanvasForHybrid(width) ? finalSatCanvas : null;
  if (!hybridSatelliteCanvas) releaseCanvas(finalSatCanvas);

  const terrainData = {
    heightMap, width, height, minHeight, maxHeight,
    satelliteTextureUrl,
    bounds: fetchBounds,
    osmFeatures, osmRequestInfo,
    usgsFallback:   false,
    sourceGeoTiffs: undefined,
    elevationUnitApplied: {
      selected: elevationUnitOverride,
      detected: lazData.verticalUnitDetected || 'unknown',
      detectionSource: lazData.verticalUnitDetectionSource || null,
      scaleToMeters: lazUnit.scale,
      source: lazUnit.source,
    },
    processingMetersPerPixel: effectiveMetersPerPixel,
    // Custom upload exports default to full processed dimensions.
    exportCropSize: null,
    raw,
  };

  // what covers the ground (ESA WorldCover), read once with the terrain
  await attachLandCover(terrainData, { onProgress: (m) => onProgress?.(m), signal });
  // which trees grow here, for the export's woods (downloaded now: the export downloads nothing)
  await attachTreeSpecies(terrainData, { onProgress: (m) => onProgress?.(m) });

  if (includeOSM && osmFeatures.length > 0) {
    const options = { Roads: true, onProgress };
    if (generateOSMTextureAsset) {
      onProgress?.('Generating OSM texture...');
      const osmResult = await generateOSMTexture(terrainData, options);
      terrainData.osmTextureUrl    = osmResult.url;
      terrainData.osmTextureCanvas = osmResult.canvas;
      terrainData.osmTextureBlob   = osmResult.blob || null;
    }
    if (generateHybridTextureAsset) {
      onProgress?.('Generating Hybrid texture...');
      const hybridResult = await generateHybridTexture(terrainData, { ...options, satelliteCanvas: hybridSatelliteCanvas });
      terrainData.hybridTextureUrl    = hybridResult.url;
      terrainData.hybridTextureCanvas = hybridResult.canvas;
      terrainData.hybridTextureBlob   = hybridResult.blob || null;
    }
    if (generateGameTextureAsset) {
      onProgress?.('Generating game map texture...');
      const gameResult = await generateGameTexture(terrainData, { ...options, satelliteCanvas: hybridSatelliteCanvas });
      terrainData.gameTextureUrl    = gameResult.url;
      terrainData.gameTextureCanvas = gameResult.canvas;
      terrainData.gameTextureBlob   = gameResult.blob || null;
    }
  }

  releaseCanvas(hybridSatelliteCanvas);
  // (what the point cloud carries: its classification layers, intensity and colour, for the upload card)
  if (pointLayers) terrainData.pointLayers = pointLayers;
  // (the 2D preview's Classes and Intensity views of it: services/lazWorker.js finishPreview)
  if (pointPreview) terrainData.pointPreview = pointPreview;
  return terrainData;
};

/**
 * Format-neutral BYOD terrain loader.
 *
 * Routes parsed upload metadata to the appropriate terrain loader while
 * preserving the same call signature used by format-specific loaders.
 */
export const loadTerrainFromUploadedElevation = async (
  uploadedElevationData,
  center,
  resolution,
  includeOSM = false,
  onProgress,
  signal,
  generationOptions = {},
) => {
  const format = String(uploadedElevationData?.sourceFormat || '').toLowerCase();
  const sourceType = String(uploadedElevationData?.sourceType || '').toLowerCase();
  const isVectorBoundsUpload = sourceType === 'vector' || format === 'gml-vector';

  if (isVectorBoundsUpload) {
    const {
      processingMetersPerPixel = 1,
      targetBounds = null,
      preferNativeCoverage = true,
      raw = false,
    } = generationOptions || {};

    const bounds = targetBounds
      || (preferNativeCoverage ? uploadedElevationData?.bounds || null : null);
    const effectiveCenter = uploadedElevationData?.center || center;
    onProgress?.('Detected vector GML upload. Using its bounds with global terrain elevation data...');

    return fetchTerrainData(
      effectiveCenter,
      resolution,
      includeOSM,
      false,
      false,
      false,
      '',
      undefined,
      onProgress,
      signal,
      {
        processingMetersPerPixel,
        targetBounds: bounds,
        raw,
      },
    );
  }

  // Prefer explicit format tags, but keep fallbacks for older metadata objects.
  const hasLazHeaderShape = Number.isFinite(Number(uploadedElevationData?.pointFormat))
    && Number.isFinite(Number(uploadedElevationData?.pointDataRecordLength));
  const isPointCloud = format === 'laz'
    || format === 'las'
    || sourceType === 'laz'
    || sourceType === 'las'
    || uploadedElevationData?.isLaz === true
    || hasLazHeaderShape;

  if (isPointCloud) {
    return loadTerrainFromLaz(
      uploadedElevationData,
      center,
      resolution,
      includeOSM,
      onProgress,
      signal,
      generationOptions,
    );
  }

  return loadTerrainFromTif(
    uploadedElevationData,
    center,
    resolution,
    includeOSM,
    onProgress,
    signal,
    generationOptions,
  );
};

/**
 * Quick health-check for the USGS TNM Access API.
 * Used by the elevation source selector to show/hide the USGS option.
 * @returns {Promise<boolean>}
 */
export const checkUSGSStatus = async () => {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    // Use empty headers to avoid preflight OPTIONS request
    const response = await fetch(`${USGS_PRODUCT_API}?max=1`, {
      headers: {},
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    return response.ok;
  } catch (e) {
    return false;
  }
};

/**
 * Fetch OSM features for an existing TerrainData object and attach the
 * resulting procedural textures (OSM + hybrid) to a cloned copy.
 *
 * Called when the user enables the OSM toggle after terrain has already been
 * generated — avoids a full re-fetch of elevation and satellite tiles.
 *
 * @returns {Promise<object>} New TerrainData with osmFeatures + texture URLs added
 */
export const addOSMToTerrain = async (
  terrainData,
  baseColor = undefined,
  onProgress,
) => {
  onProgress?.(`${fetchWord()} OpenStreetMap data...`);
  const osmFeatures = shapeRoads(await fetchOSMData(terrainData.bounds, { onStatus: onProgress }));
  const osmRequestInfo = getLastOSMRequestInfo() || {
    ...getOSMQueryParameters(terrainData.bounds),
    endpointUsed: null,
    startedAt: new Date().toISOString(),
    completedAt: new Date().toISOString(),
    elementCount: 0,
  };

  const newTerrainData = { ...terrainData, osmFeatures, osmRequestInfo };

  if (osmFeatures.length > 0) {
    const options = { Roads: true, baseColor, onProgress };
    onProgress?.("Generating OSM texture...");
    const osmResult = await generateOSMTexture(
      newTerrainData,
      options,
    );
    newTerrainData.osmTextureUrl = osmResult.url;
    newTerrainData.osmTextureCanvas = osmResult.canvas;
    newTerrainData.osmTextureBlob = osmResult.blob || null;
    onProgress?.("Generating Hybrid texture...");
    const hybridResult = await generateHybridTexture(
      newTerrainData,
      options,
    );
    newTerrainData.hybridTextureUrl = hybridResult.url;
    newTerrainData.hybridTextureCanvas = hybridResult.canvas;
    newTerrainData.hybridTextureBlob = hybridResult.blob || null;

  }

  return newTerrainData;
};

/**
 * Put the heights from before road smoothing back where the No smoothing
 * strokes ask (rawWeightLookup: 0..1 by mask (u, v)), blended by the weight.
 * Rows run north to south. Returns { cells (weight 1), eased (between) }.
 */
export function restoreRawAreas(heightMap, before, width, height, bounds, maskBounds, weightAt) {
  let cells = 0; let eased = 0;
  const mb = maskBounds || bounds;
  for (let y = 0; y < height; y++) {
    // (the samples' grid as the road smoother's: geoUtils createGridProjector; along a turned map's axes: mapFrame.js)
    for (let x = 0; x < width; x++) {
      const p = frameLatLngAt(bounds, x / Math.max(1, width - 1), y / Math.max(1, height - 1));
      const q = frameUV(mb, p.lat, p.lng);
      const w = weightAt(q.u, q.v);
      if (w <= 0) continue;
      const i = y * width + x;
      const a = heightMap[i]; const b = before[i];
      if (a === NO_DATA_VALUE || b === NO_DATA_VALUE) continue;
      heightMap[i] = a + (b - a) * w;
      if (w >= 1) cells++; else eased++;
    }
  }
  return { cells, eased };
}
