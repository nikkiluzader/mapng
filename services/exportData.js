// The export's data step: the downloads a level export needs beyond what
// Generate Data / Preview 3D fetched (the surrounding backdrop's elevation and
// satellite, the US lidar survey along the bridges), fetched ahead into the
// download cache: in the background as soon as the export panel's options ask
// for them, and finished before the export begins. The export itself then
// only processes: it finds every response in the cache (the browser's
// services/dataCache.js; the desktop app's disk cache) and runs under the
// download guard.
//
// The requests are the export's own (exportDataInputs, fetchSurroundings,
// prefetchLidarDecks), so nothing here decides what to download.
import { exportDataInputs, prefetchLidarDecks } from './beamngLidarDecks.js';
import { ensureTexturePack, textureQuality } from './buildingTexturePackStore.js';
import { BACKDROP_FETCH } from './beamngBackdrop.js';
import { fetchSurroundings } from './export3d.js';
import { fetchOsmWater } from './osm.js';
import { backdropImageryFetch } from './backdropImagery.js';

// (the backdrop's area: the map and the eight tiles round it, each the map's size)
export const backdropBounds = (b) => {
  const la = b.north - b.south; const lo = b.east - b.west;
  return { north: b.north + la, south: b.south - la, east: b.east + lo, west: b.west - lo };
};

/**
 * What the export will download for these options ({ includeBackdrop,
 * backdropElevationSource, backdropGpxzApiKey, roadType, includeBridges,
 * lidarDecks, structureSolver }), or null when nothing: { backdrop, lidar, key }.
 */
export function exportDataNeeds(terrainData, options = {}) {
  if (!terrainData?.bounds || !terrainData?.width) return null;
  const backdrop = options.includeBackdrop
    ? { source: options.backdropElevationSource || 'global30m', gpxz: options.backdropElevationSource === 'gpxz' ? String(options.backdropGpxzApiKey || '') : '',
      imagery: backdropImageryFetch({ quality: options.backdropImagery, bounds: terrainData.bounds, stitchLimit: options.backdropStitchLimit }) }
    : null;
  const lidar = options.roadType !== 'none' && options.includeBridges !== false && options.lidarDecks !== false
    && (options.structureSolver ?? 'v2') === 'v2'
    && (terrainData.osmFeatures || []).some((f) => f?.type === 'road' && f.tags?.bridge && f.tags.bridge !== 'no');
  // the water carried out over the backdrop: lakes, ponds, rivers round the
  // map (not with water off, nor where the user drew background areas)
  const water = !!backdrop && options.includeWater !== false && !(terrainData.backgroundMask || options.backgroundMask);
  // the optional building texture pack (services/buildingTexturePackStore.js): '1k' or '2k' when asked for and
  // the level gets buildings
  const textures = options.includeBuildings !== false ? textureQuality(options.buildingTextures) : null;
  if (!backdrop && !lidar && !textures) return null;
  const b = terrainData.bounds;
  const key = [b.north, b.south, b.east, b.west].map((v) => Number(v).toFixed(6)).join(',')
    + `|${terrainData.width}x${terrainData.height}|${backdrop ? `${backdrop.source}:${JSON.stringify(backdrop.imagery)}` : '-'}|${lidar ? 'lidar' : '-'}|${water ? 'water' : '-'}|${textures || '-'}`
    + `|${terrainData.backgroundMask ? JSON.stringify(terrainData.backgroundMask).length : 0}`;
  return { backdrop, lidar, water, textures, key };
}

/**
 * Fetch the export's downloads into the cache (the responses themselves are
 * dropped: the export reads them back). onProgress(text, fraction 0..1).
 * Resolves { backdrop: bool, lidar: summary | null }.
 */
export async function downloadExportData(terrainData, options = {}, { onProgress, lidarProvider, onBackdropTiles } = {}) {
  const needs = exportDataNeeds(terrainData, options);
  if (!needs) return { backdrop: false, lidar: null };
  // (the texture pack first, on its own: its files come from MapNG's server, a few at a time; a failure leaves the
  // level on the game's own materials and is said, not thrown: the other downloads still matter)
  let texturePack = null;
  if (needs.textures) {
    try { texturePack = await ensureTexturePack(needs.textures, { onProgress: (text, f) => onProgress?.(text, (needs.backdrop || needs.lidar || needs.water ? 0.5 : 1) * (f || 0)) }); }
    catch (err) { console.warn('[Export data] the building textures could not be downloaded:', err?.message || err); texturePack = { failed: String(err?.message || err) }; }
    if (!needs.backdrop && !needs.lidar && !needs.water) { onProgress?.('Downloads ready', 1); return { backdrop: false, lidar: null, texturePack }; }
  }
  const { terrainData: td, squareSize } = exportDataInputs(terrainData, options);
  const parts = (needs.backdrop ? 1 : 0) + (needs.lidar ? 1 : 0) + (needs.water ? 1 : 0);
  let done = 0;
  const step = (text, f) => onProgress?.(text, (done + Math.max(0, Math.min(1, f || 0))) / parts);
  const out = { backdrop: false, lidar: null, surroundWater: null, texturePack };
  // The three downloads need nothing from each other: all at once, the step as long as the slowest (one after
  // another, a city's took 70 s more than its bridge heights alone). One line under the bar: the bridge heights'
  // when they are read (the longest), the surroundings' otherwise; the rest run beside it.
  const lineOf = needs.lidar ? 'lidar' : needs.backdrop ? 'backdrop' : 'water';
  const say = (who, text, f) => { if (who === lineOf) step(text, f); };
  const backdropRun = needs.backdrop ? (async () => {
    say('backdrop', 'Downloading the surroundings (elevation and satellite, 8 tiles)…', 0);
    const tiles = await fetchSurroundings(td, (text) => say('backdrop', `Surroundings: ${String(text).replace(/\.\.\.$/, '…')}`, 0), {
      ...BACKDROP_FETCH,
      ...needs.backdrop.imagery,
      elevationSource: needs.backdrop.source,
      gpxzApiKey: needs.backdrop.gpxz,
      onDownloadProgress: ({ completedTotal, total }) => { if (total > 0) say('backdrop', 'Downloading the surroundings…', completedTotal / total); },
    });
    out.backdrop = true;
    // (the desktop runner keeps small copies for the 2D preview: desktop/runner/prefetchJob.mjs)
    if (onBackdropTiles) out.previewTiles = await onBackdropTiles(tiles, needs.key);
    done++;
  })() : null;
  const lidarRun = needs.lidar ? (async () => {
    say('lidar', 'Reading measured bridge heights (US lidar survey)…', 0);
    try {
      const r = await prefetchLidarDecks(td, squareSize, { lidarProvider }, (k, n) => say('lidar', `Bridge heights (US lidar): node ${k + 1} of ${n}…`, n ? k / n : 0));
      out.lidar = r?.skipped ? { skipped: r.skipped } : { dataset: r.dataset, nodes: r.nodes, bytes: r.bytes };
    } catch (err) {
      out.lidar = { skipped: String(err?.message || err) };
    }
    done++;
  })() : null;
  const waterRun = needs.water ? (async () => {
    say('water', 'Downloading the lakes and rivers round the map…', 0);
    try {
      out.surroundWater = await fetchOsmWater(backdropBounds(td.bounds));
    } catch (err) {
      console.warn('[Export data] the water round the map could not be read:', err?.message || err);
      out.surroundWater = null;
    }
    done++;
  })() : null;
  // (the line's own download done first, the others still going: said so)
  const lineRun = { lidar: lidarRun, backdrop: backdropRun, water: waterRun }[lineOf];
  if (lineRun) {
    await lineRun;
    const rest = [backdropRun, lidarRun, waterRun].filter((r) => r && r !== lineRun);
    if (rest.length) { step('Finishing the other downloads (surroundings, water round the map)…', 0); await Promise.all(rest); }
  }
  await Promise.all([backdropRun, lidarRun, waterRun].filter(Boolean));
  onProgress?.('Downloads ready', 1);
  return out;
}

// ---- one data step per area and options, shared by the panel and the export ----

const runs = new Map();   // key → { promise, state: { status, text, fraction, result, error } }
const listeners = new Set();
const emit = () => { for (const fn of listeners) fn(); };

/**
 * The backdrop's eight tiles as the data step downloaded them, read back from
 * the cache: { NW: { bounds, satelliteDataUrl, heightMap, width, height }, … }.
 * The 2D preview draws these (what the export will build its backdrop from),
 * so it asks only once the step is done: the same requests, answered from
 * the cache. Null when these options have no backdrop.
 */
const backdropTilesOf = new Map();
export async function loadBackdropTiles(terrainData, options = {}) {
  const needs = exportDataNeeds(terrainData, options);
  if (!needs?.backdrop) return null;
  const { terrainData: td } = exportDataInputs(terrainData, options);
  // (kept for this data step: reopening the preview shows them at once)
  const have = backdropTilesOf.get(needs.key);
  if (have) return have;
  // (the desktop app: the small copies its data step's runner kept, read from disk. Rebuilding the eight tiles here
  // stitched the backdrop's satellite and heights in the window, up to 16384 px a side each, about 1 GB apiece: the
  // window ran out of memory on a big level, report MR-VYQGBY, Chromium's out-of-memory code in its crash dump)
  const kept = runs.get(needs.key)?.state?.result;
  if (kept?.previewTiles && kept.previewBase) {
    const tiles = readPreviewTiles(kept.previewTiles, kept.previewBase);
    backdropTilesOf.clear();
    backdropTilesOf.set(needs.key, tiles);
    tiles.catch(() => backdropTilesOf.delete(needs.key));
    return tiles;
  }
  const tiles = fetchSurroundings(td, undefined, { ...BACKDROP_FETCH, ...needs.backdrop.imagery, elevationSource: needs.backdrop.source, gpxzApiKey: needs.backdrop.gpxz });
  backdropTilesOf.clear();           // (one terrain's backdrop at a time: eight pictures and heightmaps)
  backdropTilesOf.set(needs.key, tiles);
  tiles.catch(() => backdropTilesOf.delete(needs.key));
  return tiles;
}

// (the runner's preview copies: { POS: { bounds, width, height, minHeight, maxHeight, sat, hm } } as files under base)
async function readPreviewTiles(list, base) {
  const out = {};
  for (const [pos, t] of Object.entries(list || {})) {
    const heightMap = t.hm ? new Float32Array(await (await fetch(`${base}/${t.hm}`)).arrayBuffer()) : null;
    out[pos] = { bounds: t.bounds, width: t.width, height: t.height, minHeight: t.minHeight, maxHeight: t.maxHeight, heightMap, satelliteDataUrl: t.sat ? `${base}/${t.sat}` : null };
  }
  return out;
}

/** Watch the data step's state (the export panel's line under Surroundings). Returns unsubscribe. */
export function onExportDataChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** The data step's state for these options: null (nothing to download) or { status: 'running' | 'done' | 'failed', text, fraction }. */
export function exportDataState(terrainData, options) {
  const needs = exportDataNeeds(terrainData, options);
  if (!needs) return null;
  return runs.get(needs.key)?.state || { status: 'idle', text: '', fraction: 0 };
}

/**
 * Start (or join) the data step for these options. run(terrainData, options,
 * onProgress) does the downloads: downloadExportData in the page, the desktop
 * app's runner there. Resolves when they're in the cache.
 */
export function ensureExportData(terrainData, options, { run = downloadExportData, onProgress } = {}) {
  const needs = exportDataNeeds(terrainData, options);
  if (!needs) return Promise.resolve(null);
  const have = runs.get(needs.key);
  if (have && have.state.status !== 'failed') {
    if (onProgress) { const off = onExportDataChange(() => onProgress(have.state.text, have.state.fraction)); have.promise.finally(off); }
    return have.promise;
  }
  const state = { status: 'running', text: '', fraction: 0, result: null, error: null };
  const entry = { state, promise: null };
  runs.set(needs.key, entry);
  emit();
  entry.promise = Promise.resolve()
    .then(() => run(terrainData, options, (text, fraction) => { state.text = text; state.fraction = fraction; onProgress?.(text, fraction); emit(); }))
    .then((result) => { state.status = 'done'; state.result = result; state.fraction = 1; emit(); return result; })
    .catch((error) => { state.status = 'failed'; state.error = String(error?.message || error); emit(); throw error; });
  return entry.promise;
}

/** Forget these options' data step, so the next ensureExportData runs it again (a retry after a download that failed inside it). */
export function forgetExportData(terrainData, options) {
  const needs = exportDataNeeds(terrainData, options);
  if (needs && runs.get(needs.key)?.state.status !== 'running') { runs.delete(needs.key); emit(); }
}

/** Forget finished data steps (a new terrain). */
export function resetExportData() { runs.clear(); backdropTilesOf.clear(); emit(); }
