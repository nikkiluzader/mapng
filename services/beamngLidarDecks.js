// Measured bridge deck heights: which bridges to ask about, the lidar provider and the prefetch.
// Moved out of exportBeamNGLevel.js unchanged.
import { levelXY, levelLatLng } from './mapFrame.js';
import { backgroundLookup, filterFeaturesByBackground } from './backgroundMask.js';
import { cropHeightmap, cropOSMFeatures, adjustBounds } from './cropTerrain.js';
import { pickFlagCell } from './flagPlacement.js';
import { prepareSurvey } from './lidarDecks.js';
import { withProcessHandlersKept } from './keepProcessHandlers.js';
import { fastHypot } from './fastMath.js';
import {
  roundTo, getTerrainHeightAtWorldXY, computeBeamNGTerrainSize, filterOSMFeaturesToBounds, computeSquareSize,
} from './beamngExportBase.js';

/**
 * Find the highest sampled terrain point and return world-space [x,y,z].
 */
// The flag at the map's summit (services/flagPlacement.js: spikes and the
// map's edges left out), on a terrain vertex as the game draws it (samples
// squareSize apart from minus half the extent, rows from the south), its
// foot 10 cm into the ground.
export function findHighestTerrainPoint(terrainData, squareSize) {
  const { width, height, heightMap, minHeight } = terrainData;
  const cell = pickFlagCell(terrainData);
  if (!cell) return [0, 0, 0];
  const j = height - 1 - cell.row;
  return [
    roundTo((cell.col - width / 2) * squareSize, 3),
    roundTo((j - height / 2) * squareSize, 3),
    roundTo(heightMap[cell.row * width + cell.col] - (Number(minHeight) || 0) - 0.1, 3),
  ];
}

/**
 * Sample terrain height at a lat/lng using bilinear interpolation.
 *
 * Returned value is world-space Z relative to terrain minHeight.
 */
/** Mean terrain height (m) from a strided sample of the heightmap, or null. */
export function sampleMeanHeight(terrainData) {
  const hm = terrainData?.heightMap;
  if (!hm?.length) return null;
  const stride = Math.max(1, Math.floor(hm.length / 65536));
  let sum = 0;
  let n = 0;
  for (let i = 0; i < hm.length; i += stride) {
    const h = hm[i];
    if (Number.isFinite(h) && h > -32760) { sum += h; n++; }
  }
  return n ? sum / n : null;
}




/**
 * Convert a geographic point to BeamNG world-space coordinates.
 */
/**
 * The laz decoder and the survey index in the browser (the WASM and the index
 * are served by the app); a script passes its own (options.lidarProvider).
 */
export async function defaultLidarProvider() {
  // (in Node, the desktop app's export runner: laz-perf's Node build, which
  // finds its own WASM; the web build's directory import fails there, and the
  // installed app built every bridge deck without its measured height)
  const inNode = typeof process !== 'undefined' && !!process.versions?.node && typeof window === 'undefined';
  const lp = inNode
    // (without the handlers its Emscripten start-up adds, which throw any stray failure: services/keepProcessHandlers.js)
    ? await withProcessHandlersKept(async () => (await import(/* @vite-ignore */ ['laz-perf', 'lib', 'node', 'index.js'].join('/'))).createLazPerf())
    : await (await import('laz-perf/lib/web')).createLazPerf({ locateFile: (path) => (path.endsWith('.wasm') ? '/laz-perf.wasm' : path) });
  const index = (await (await fetch('/ept-index.json')).json()).datasets;
  return { index, lp, fetchImpl: (...a) => fetch(...a) };
}

const isMovableBridge = (tags = {}) => tags.bridge === 'movable' || !!tags['bridge:movable'];

/**
 * What the export's downloads are made from, without the export: the terrain
 * cropped to its square power of two (heights, bounds, OSM: no textures) and
 * its features as the export filters them (to the bounds, out of background
 * areas), with its square size. The export's data step
 * (services/exportData.js) fetches the backdrop and the bridge survey from
 * this, the same requests the export then finds in the cache.
 */
export function exportDataInputs(terrainData, options = {}) {
  let td = terrainData;
  // (a chunk keeps its own size, as the export's prepare stage does: services/beamngStagePrepare.js)
  const size = Array.isArray(options?.chunkCore) && td.width === td.height ? td.width : computeBeamNGTerrainSize(td.width, td.height);
  if (td.width !== size || td.height !== size) {
    const startX = Math.floor((td.width - size) / 2); const startY = Math.floor((td.height - size) / 2);
    const heightMap = cropHeightmap(td.heightMap, td.width, td.height, startX, startY, size);
    let minHeight = Infinity; let maxHeight = -Infinity;
    for (let i = 0; i < heightMap.length; i++) { const h = heightMap[i]; if (h < minHeight) minHeight = h; if (h > maxHeight) maxHeight = h; }
    if (minHeight === Infinity) minHeight = td.minHeight;
    if (maxHeight === -Infinity) maxHeight = td.maxHeight;
    const bounds = adjustBounds(td.bounds, td.width, td.height, startX, startY, size);
    td = { ...td, width: size, height: size, heightMap, minHeight, maxHeight, bounds, osmFeatures: cropOSMFeatures(td.osmFeatures, bounds) };
  }
  let features = filterOSMFeaturesToBounds(td.osmFeatures, td.bounds);
  const bgMask = td.backgroundMask || options.backgroundMask || null;
  const bgLook = bgMask ? backgroundLookup(bgMask, { n: 2048 }) : null;
  if (bgLook && features?.length) features = filterFeaturesByBackground(features, bgLook, bgMask.bounds);
  return { terrainData: { ...td, osmFeatures: features }, squareSize: computeSquareSize(td) };
}

/**
 * A level's survey as one of its chunks reads it: the same points, in the chunk's own metres (level metres = chunk
 * metres + offsetM). The survey is read once for the whole level (services/exportBeamNGLevel.js): a chunk asking for
 * its own part asked for other pieces of it than Generate had downloaded, the export downloads nothing, and every
 * chunk went without ("Lidar decks: skipped" four times for one 4096 map whose one-grid export read 400 nodes):
 * its bridges were then guessed, a viaduct the survey holds at 15 to 20 m dipping to the street between its ramps.
 */
export function surveyForChunk(survey, offsetM) {
  if (!survey || survey.skipped || !survey.grid) return survey || null;
  const dx = Number(offsetM?.x) || 0; const dy = Number(offsetM?.y) || 0;
  const g = survey.grid;
  const near = (x, y, r, fn) => g.near(x + dx, y + dy, r, (px, py, pz, c) => fn(px - dx, py - dy, pz, c));
  // (result: each chunk's own pins, not shared)
  return { ...survey, grid: { count: g.count, cell: g.cell, grid: g.grid, near }, result: undefined, fromLevel: true };
}

/**
 * Measured bridge heights (US lidar, lidarDecks.js): the survey along the
 * export's bridge ways, read before the roads are laid out (the solver takes
 * it as pins). Returns prepareSurvey's lookups or { skipped }.
 */
export async function prefetchLidarDecks(terrainData, squareSize, options, onProgress) {
  const { bounds, width } = terrainData; const ws = width * squareSize;
  const toLocal = (lat, lng) => levelXY(bounds, lat, lng, ws);
  const toGeo = (x, y) => { const ll = levelLatLng(bounds, x, y, ws); return [ll.lat, ll.lng]; };
  const bridgeLines = [];
  for (const f of terrainData.osmFeatures || []) {
    const t = f.tags || {};
    if (f.type !== 'road' || !t.bridge || t.bridge === 'no' || isMovableBridge(t) || !(f.geometry?.length > 1)) continue;
    const raw = f.geometry.map((p) => toLocal(p.lat, p.lng));
    if (!raw.some(([x, y]) => Math.abs(x) < ws / 2 && Math.abs(y) < ws / 2)) continue;
    const pts = [];
    for (let i = 0; i + 1 < raw.length; i++) {
      const [ax, ay] = raw[i]; const [bx, by] = raw[i + 1];
      const n = Math.max(1, Math.round(fastHypot(bx - ax, by - ay) / 4));
      for (let k = 0; k < n; k++) pts.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n]);
    }
    pts.push(raw.at(-1));
    bridgeLines.push({ pts });
  }
  if (!bridgeLines.length) return { skipped: 'no bridges' };
  const provider = options.lidarProvider ? await options.lidarProvider() : await defaultLidarProvider();
  const minHeight = Number(terrainData.minHeight) || 0;
  const maxHeight = Number(terrainData.maxHeight) || minHeight + 100;
  return prepareSurvey({
    bridgeLines, toGeo, toLocal, provider, onProgress,
    demAtAbs: (x, y) => getTerrainHeightAtWorldXY(x, y, terrainData, squareSize) + minHeight,
    zAbs: [minHeight, maxHeight + 60],
  });
}
