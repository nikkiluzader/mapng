// A square map exported in chunks (refs/output/chunked-pipeline-plan.md "Phase 2"). Each chunk's terrain data is cut
// from the finished map, not generated again: its heights, bounds, land cover and textures on its window, the map
// data whole (the export keeps every feature that touches its bounds, unclipped: a building across the window's edge
// keeps its shape). A chunk is then exported as a map of its own, keeping only its core (services/chunkedExport.js).
import { cropHeightmap, adjustBounds } from './cropTerrain.js';
import { squareChunkLayout, SQUARE_CORE_PX, SQUARE_MARGIN_PX } from './chunkLayout.js';
import { exportChunked } from './chunkedExport.js';
import { isTurned } from './mapFrame.js';
import { computeSquareSize } from './beamngExportBase.js';
import { getTerrainTextureBlob, fitBaseTexture, heightmapPngFromStored } from './beamngLevelImages.js';
import { makeAoBlob, makeNormalBlob, makeRoughnessBlob } from './osmTerrainMaterials.js';
import { planLevelWater } from './levelWater.js';
import { waterOutlineKey } from './beamngWater.js';
import { bedWindow, bedsFromWindow } from './chunkWork.js';
import { saveGuestPlans } from './chunkGuest.js';

const TEXTURE_KINDS = ['osm', 'game', 'hybrid'];

/** An image (URL, Blob or canvas) as a canvas: drawn once. */
async function asCanvas(src) {
  if (!src) return null;
  if (typeof src.getContext === 'function') return src;
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  try {
    const img = await new Promise((resolve, reject) => {
      const im = new Image(); im.crossOrigin = 'anonymous';
      im.onload = () => resolve(im); im.onerror = () => reject(new Error('the image could not be read'));
      im.src = url;
    });
    const c = document.createElement('canvas'); c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height;
    c.getContext('2d').drawImage(img, 0, 0);
    return c;
  } finally { if (typeof src !== 'string') URL.revokeObjectURL(url); }
}

/** The part of a texture over grid pixels [x0, x0 + size) of a W-wide map, at the texture's own resolution. */
export function cropCanvas(src, W, x0, y0, size) {
  const sx = src.width / W; const sy = src.height / W;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(size * sx)); c.height = Math.max(1, Math.round(size * sy));
  c.getContext('2d').drawImage(src, x0 * sx, y0 * sy, size * sx, size * sy, 0, 0, c.width, c.height);
  return c;
}

/** A land cover grid (n x n over the map) over a chunk's window, at the same cell size. */
export function cropLandCover(landCover, W, x0, y0, size) {
  if (!landCover?.grid || landCover.grid.length !== landCover.n * landCover.n) return landCover;
  const { grid, n } = landCover;
  const n2 = Math.max(1, Math.round((n * size) / W));
  const g = new Uint8Array(n2 * n2);
  for (let r = 0; r < n2; r++) {
    const sr = Math.min(n - 1, Math.floor(((y0 + ((r + 0.5) * size) / n2) / W) * n));
    for (let c = 0; c < n2; c++) g[r * n2 + c] = grid[sr * n + Math.min(n - 1, Math.floor(((x0 + ((c + 0.5) * size) / n2) / W) * n))];
  }
  return { ...landCover, grid: g, n: n2 };
}

/**
 * A square window of the map as a map of its own, heights and land cover only (no textures): what a solve of the
 * roads needs. x0, y0: its north-west corner on the map's grid; size: its side in pixels.
 */
export function cutMapWindow(td, x0, y0, size) {
  const W = Number(td.width);
  const heightMap = cropHeightmap(td.heightMap, W, W, x0, y0, size);
  let minHeight = Infinity; let maxHeight = -Infinity;
  for (let i = 0; i < heightMap.length; i++) { const h = heightMap[i]; if (h < -10000) continue; if (h < minHeight) minHeight = h; if (h > maxHeight) maxHeight = h; }
  if (minHeight === Infinity) { minHeight = td.minHeight; maxHeight = td.maxHeight; }
  const out = {
    ...td, width: size, height: size, heightMap, minHeight, maxHeight,
    bounds: adjustBounds(td.bounds, W, W, x0, y0, size),
    landCover: cropLandCover(td.landCover, W, x0, y0, size),
    exportCropSize: null, exportCropStart: null, paintedPaintLayerBlob: null, paintedTextureBlob: null,
    satelliteTextureUrl: null, satelliteBlob: null,
  };
  for (const kind of TEXTURE_KINDS) { out[`${kind}TextureCanvas`] = null; out[`${kind}TextureBlob`] = null; out[`${kind}TextureUrl`] = null; }
  return out;
}

/**
 * cut(chunk) -> the chunk's terrainData; done(chunkTd) lets its satellite picture go. td: the finished square map
 * (Generate's terrainData). The textures the map holds are read once (the satellite picture decoded on the first
 * chunk), then every chunk's part drawn from them.
 */
export function createChunkCutter(td, { log = () => {} } = {}) {
  const W = Number(td.width);
  if (!(W > 0) || td.height !== td.width) throw new Error(`a map cut in chunks must be square (${td.width} x ${td.height})`);
  const sources = {};
  let satellite;   // (undefined: not read yet; null: none or unreadable)
  async function source(kind) {
    if (kind in sources) return sources[kind];
    const src = td[`${kind}TextureCanvas`] || td[`${kind}TextureBlob`] || td[`${kind}TextureUrl`];
    try { sources[kind] = src ? await asCanvas(src) : null; } catch (e) { log(`the ${kind} texture could not be read (${e?.message || e}); chunks go without it`); sources[kind] = null; }
    return sources[kind];
  }
  async function cut(c) {
    const { x0, y0, size } = c;
    const heightMap = cropHeightmap(td.heightMap, W, W, x0, y0, size);
    let minHeight = Infinity; let maxHeight = -Infinity;
    for (let i = 0; i < heightMap.length; i++) { const h = heightMap[i]; if (h < -10000) continue; if (h < minHeight) minHeight = h; if (h > maxHeight) maxHeight = h; }
    if (minHeight === Infinity) { minHeight = td.minHeight; maxHeight = td.maxHeight; }
    const out = {
      ...td, width: size, height: size, heightMap, minHeight, maxHeight,
      bounds: adjustBounds(td.bounds, W, W, x0, y0, size),
      landCover: cropLandCover(td.landCover, W, x0, y0, size),
      exportCropSize: null, exportCropStart: null,
      // (the chunk's window on the map: where it takes its part of the level's water plan)
      levelWindow: { x0, y0, size },
      // (the map's own edit-session layers belong to the whole map)
      paintedPaintLayerBlob: null,
    };
    for (const kind of TEXTURE_KINDS) {
      const src = await source(kind);
      // (the export reads a texture's canvas first: services/beamngLevelImages.js getTerrainTextureBlob)
      out[`${kind}TextureCanvas`] = src ? cropCanvas(src, W, x0, y0, size) : null;
      out[`${kind}TextureBlob`] = null; out[`${kind}TextureUrl`] = null;
    }
    if (satellite === undefined) {
      try { satellite = td.satelliteTextureUrl ? await asCanvas(td.satelliteTextureUrl) : null; } catch (e) { log(`the satellite picture could not be read (${e?.message || e}); chunks go without it`); satellite = null; }
    }
    out.satelliteTextureUrl = null;
    if (satellite) {
      const part = cropCanvas(satellite, W, x0, y0, size);
      const blob = await new Promise((r) => part.toBlob(r, 'image/png'));
      out.satelliteTextureUrl = blob ? URL.createObjectURL(blob) : null;
      out.satelliteBlob = blob || null;
    }
    // (a painted base texture is read from its blob: services/beamngLevelImages.js)
    if (td.paintedTextureBlob) {
      if (!('painted' in sources)) {
        try { sources.painted = await asCanvas(td.paintedTextureBlob); } catch (e) { log(`the painted texture could not be read (${e?.message || e}); chunks go without it`); sources.painted = null; }
      }
      out.paintedTextureBlob = sources.painted ? await new Promise((r) => cropCanvas(sources.painted, W, x0, y0, size).toBlob(r, 'image/png')) : null;
    }
    return out;
  }
  function done(chunkTd) {
    if (chunkTd?.satelliteTextureUrl && chunkTd.satelliteTextureUrl !== td.satelliteTextureUrl) URL.revokeObjectURL(chunkTd.satelliteTextureUrl);
  }
  /** Lets the decoded textures go (each as big as the map: a 16k texture is 1 GiB). A later cut reads them again. */
  function release() {
    for (const k of Object.keys(sources)) { const c = sources[k]; if (c && c !== td[`${k}TextureCanvas`]) { c.width = 0; c.height = 0; } delete sources[k]; }
    if (satellite) { satellite.width = 0; satellite.height = 0; }
    satellite = undefined;
  }
  return { cut, done, release, size: W };
}

/**
 * A chunk's part of the level's standing water, for its export (levelWater): (chunkTerrainData) -> { levelOf, beds,
 * report, minHeight } | null. waterMeta: the level's plan as kept ({ levels, report }, services/levelWater.js);
 * tdMin: the map's lowest height; plan(): the plan itself while the level's process still holds it (a chunk cut
 * from the map, not read back from the store).
 */
export function chunkWaterFor({ waterMeta, tdMin, plan = () => null }) {
  const levels = waterMeta?.levels ? new Map(waterMeta.levels) : null;
  const levelOf = levels ? (f) => { const k = waterOutlineKey(f); return k == null ? undefined : levels.has(k) ? levels.get(k) : null; } : null;
  return (ctd) => {
    if (!levelOf || !ctd.levelWindow) return null;
    const water = plan();
    // (river surfaces stay each chunk's own: the one-grid export plans them after the roads have cut the ground at
    // their bridges, and the never-rising rule carries those dips downstream; planned on Generate's ground they came
    // out 1.6 m over one grid's down Chicago's South Branch, where a chunk's own were within ~0.2 m. riversIn is kept
    // for a plan made after the roads)
    return { levelOf, beds: ctd.levelBed !== undefined ? bedsFromWindow(ctd.levelBed) : water ? water.bedsIn(ctd.levelWindow) : bedsFromWindow(null), report: waterMeta.report, minHeight: tdMin };
  };
}

/** A chunk's terrain data read back from the chunk store (its input, cut from the map before the first chunk). td: the map, its big arrays not needed. */
export async function restoreChunkInput(work, td, c) {
  const rec = await work.getInput(c.key);
  if (!rec) throw new Error(`its input is missing from the chunk store`);
  const out = {
    ...td, width: c.size, height: c.size, heightMap: rec.heightMap, minHeight: rec.minHeight, maxHeight: rec.maxHeight,
    bounds: rec.bounds, levelWindow: rec.levelWindow, levelBed: rec.levelBed ?? null,
    landCover: rec.landCover && rec.landCoverGrid ? { ...rec.landCover, grid: rec.landCoverGrid } : rec.landCover,
    exportCropSize: null, exportCropStart: null, paintedPaintLayerBlob: null,
    satelliteTextureUrl: rec.satellite ? URL.createObjectURL(rec.satellite) : null, satelliteBlob: null,
    paintedTextureBlob: rec.painted || null,
  };
  for (const kind of TEXTURE_KINDS) { out[`${kind}TextureCanvas`] = null; out[`${kind}TextureBlob`] = rec[`tex_${kind}`] || null; out[`${kind}TextureUrl`] = null; }
  return out;
}

// ── the export of a square map in chunks, with one real terrain ───────────────────────────────────────────────

// (the level terrain's range round the finished map's: the export lowers ground under roads and water and raises it
// at embankments by metres, and the range is fixed before the first chunk is exported; a height outside it is
// clamped and counted in the merge's log)
export const LEVEL_TERRAIN_MARGIN_M = 40;

/** The level terrain's stored base and range for a map with heights min..max (metres). */
export function levelTerrainRange(min, max, margin = LEVEL_TERRAIN_MARGIN_M) {
  const base = Math.floor(min - margin);
  return { base, maxHeight: Math.max(1, Math.ceil(max + margin - base)) };
}

/**
 * A square map (Generate's terrainData, td) exported in chunks with one real terrain: the chunks cut from the map
 * (createChunkCutter), each exported by exportChunk (the one-grid export) keeping its core, merged into one level whose
 * terrain.ter, heightmap and base texture are written once for the whole map. Maps up to the core size are one chunk.
 * Returns exportChunked's result.
 */
export async function exportSquareInChunks({ JSZip, td, center, levelName, exportChunk, options = {}, levelInfo = null, levelExtras = null, onProgress = () => {}, log = () => {}, signal = null, sink = null, core = SQUARE_CORE_PX, margin, work = null, releaseMap = false, pool = null }) {
  const W = Number(td.width);
  if (td.height !== td.width || (W & (W - 1)) !== 0) throw new Error(`a map exported in chunks with one terrain must be a square power of two (${td.width} x ${td.height})`);
  const mpp = computeSquareSize(td);
  const layout = squareChunkLayout(W, { core, ...(margin != null ? { margin } : {}) });
  const cutter = createChunkCutter(td, { log });
  const { base, maxHeight } = levelTerrainRange(Number(td.minHeight), Number(td.maxHeight));
  log(`square map ${W} x ${W} at ${mpp} m: ${layout.length} chunk(s); the level's terrain stores ${base} m to ${base + maxHeight} m (the map's ${Number(td.minHeight).toFixed(1)} to ${Number(td.maxHeight).toFixed(1)} m and ${LEVEL_TERRAIN_MARGIN_M} m either side)`);
  // the level's base texture: the map's own, fitted to the level's grid once (each chunk's is a part of the same)
  const baseTexture = options.baseTexture || 'hybrid';
  let texture = null;
  try {
    const src = await getTerrainTextureBlob(td, baseTexture);
    const fit = src ? await fitBaseTexture(src, W, { allowFiner: baseTexture !== 'none' && baseTexture !== 'osm' && baseTexture !== 'game' }) : null;
    if (fit?.blob) texture = { blob: fit.blob, size: fit.size };
    log(`base texture: ${texture ? `the map's ${baseTexture} texture at ${texture.size} px for the whole level` : 'none could be read'}`);
  } catch (e) { log(`base texture: the map's could not be read (${e?.message || e}); the level goes without one`); }
  const terrain = {
    N: W, squareSize: mpp, base, maxHeight, texture,
    // (the materials' flat base companions at the base texture's size, as services/osmTerrainMaterials.js makes them)
    sharedTextures: async (size) => [
      { path: 'shared_ao.png', blob: await makeAoBlob(size) }, { path: 'shared_nm.png', blob: await makeNormalBlob(0, size) },
      { path: 'shared_r.png', blob: await makeRoughnessBlob(180, 0, size) }, { path: 'shared_ao_sm.png', blob: await makeAoBlob(1024) },
      { path: 'shared_nm_sm.png', blob: await makeNormalBlob(0, 1024) }, { path: 'shared_r_sm.png', blob: await makeRoughnessBlob(180, 0, 1024) },
    ],
    heightmapPng: (lt) => heightmapPngFromStored(lt.heights, lt.N),
    // (built once from the merged terrain: the caller's, with the water plan's lakes that reach the map's edge)
    levelExtras: levelExtras ? (ctx) => levelExtras({ ...ctx, edgeLakes: waterMeta?.edgeLakes || [] }) : null,
  };
  // the level's standing water, decided once from the whole map (services/levelWater.js); a single chunk is the map
  // (work: the chunk store, services/chunkWork.js; what a run that stopped finished, and the inputs it cut)
  let finishedKeys = new Set();
  if (work) {
    try { ({ finished: finishedKeys } = await work.open()); } catch (e) { log(`chunk store: could not be opened (${e?.message || e}); the chunks are cut from the map as they are exported, nothing kept on disk`); work = null; }
  }
  const tdMin = Number(td.minHeight) || 0;
  let toCut = layout.filter((c) => !finishedKeys.has(c.key));
  if (work) { const missing = []; for (const c of toCut) if (!(await work.hasInput(c.key))) missing.push(c); toCut = missing; }
  // (a store without room for the level: the chunks are cut as they are exported, as without one. Per chunk about
  // 4 bytes a pixel of input (heights, textures as PNG) and 30 of finished chunk (its zip, heights and layers))
  if (work) {
    const px = layout[0].size ** 2;
    const need = toCut.length * px * 10 + (layout.length - finishedKeys.size) * px * 30;
    const free = await work.free().catch(() => null);
    log(`chunk store: about ${(need / 2 ** 30).toFixed(1)} GB needed on disk for ${toCut.length} input(s) and ${layout.length - finishedKeys.size} finished chunk(s); ${free == null ? 'free space unknown' : `${(free / 2 ** 30).toFixed(1)} GB free`}`);
    if (free != null && free < need * 1.2 + 2 * 2 ** 30) {
      log(`chunk store: not enough free space; the chunks are cut from the map as they are exported and nothing is kept for a resume`);
      work = null; finishedKeys = new Set(); toCut = layout;
    }
  }
  // the level's standing water, decided once from the whole map (services/levelWater.js); a single chunk is the map.
  // Kept in the store with each chunk's part of the beds: a resume whose chunks are all cut plans nothing again
  let water = null; let waterMeta = null;
  if (options.includeWater !== false && layout.length > 1) {
    if (work) waterMeta = await work.getMeta('water').catch(() => null);
    if (!waterMeta || toCut.length) {
      onProgress({ step: 'plan' });
      try {
        water = planLevelWater(td, { squareSize: mpp, seaLevelOffset: options.seaLevelOffset, shallow: !(options.shapeTerrain !== false && options.shapeExtras !== false), log });
      } catch (e) { log(`level water: the whole map's plan failed (${e?.message || e}); each chunk plans its own`); water = null; }
      waterMeta = water ? { levels: water.levelEntries(), report: water.report, edgeLakes: water.edgeLakes() } : { none: true };
      if (work) await work.putMeta('water', waterMeta);
    } else log(`level water: the plan kept from the run that stopped (${waterMeta.none ? 'none' : `${waterMeta.levels.length} lake level(s)`})`);
  }
  const waterFor = chunkWaterFor({ waterMeta, tdMin, plan: () => water });

  // every chunk still to export cut from the map and kept on disk first; then the map's big arrays can go
  if (work && toCut.length) {
    const t0 = Date.now(); let bytes = 0;
    for (let k = 0; k < toCut.length; k++) {
      signal?.throwIfAborted?.();
      const c = toCut[k];
      onProgress({ step: 'save', chunk: layout.indexOf(c) + 1, of: layout.length });
      const ctd = await cutter.cut(c);
      try {
        const rec = {
          heightMap: ctd.heightMap, minHeight: ctd.minHeight, maxHeight: ctd.maxHeight, bounds: ctd.bounds, levelWindow: ctd.levelWindow,
          landCover: ctd.landCover?.grid ? { ...ctd.landCover, grid: null } : ctd.landCover ?? null, landCoverGrid: ctd.landCover?.grid || null,
          levelBed: water ? bedWindow(water.bedsIn(ctd.levelWindow), c.size) : null,
          satellite: ctd.satelliteBlob || null,
          painted: ctd.paintedTextureBlob || null,
        };
        for (const kind of TEXTURE_KINDS) {
          const cv = ctd[`${kind}TextureCanvas`];
          rec[`tex_${kind}`] = cv ? await new Promise((r) => cv.toBlob(r, 'image/png')) : null;
        }
        bytes += await work.putInput(c.key, rec);
      } finally { cutter.done(ctd); }
    }
    log(`chunk store: ${toCut.length} chunk input(s) cut from the map and kept on disk in ${((Date.now() - t0) / 1000).toFixed(1)} s (${(bytes / 2 ** 20).toFixed(0)} MB)`);
  }
  if (work) {
    // (each chunk reads its own part back from now on: the decoded textures go, the lake beds' edits, and with
    // releaseMap (a caller that owns the map, the desktop runner) its heights and textures too)
    cutter.release(); water = null;
    if (releaseMap) {
      // (let go for real: a canvas keeps its pixels until it is collected, and nothing asks for a collection while
      // the script's own memory is small; a picture's blob: address keeps its blob. A 16384 map held 3 GB of
      // canvases and pictures through all 64 chunks this way, 2026-12-08. A canvas of no size has no pixels.)
      let freed = 0;
      const dropUrl = (u) => { if (typeof u === 'string' && u.startsWith('blob:')) { try { URL.revokeObjectURL(u); } catch { /* not ours */ } } };
      const dropCanvas = (cv) => { if (cv && cv.width > 0 && cv.height > 0) { freed += cv.width * cv.height * 4; try { cv.width = 0; cv.height = 0; } catch { /* not resizable */ } } };
      if (td.heightMap) freed += td.heightMap.byteLength || 0;
      dropUrl(td.satelliteTextureUrl);
      td.heightMap = null; td.satelliteTextureUrl = null; td.paintedTextureBlob = null;
      for (const kind of TEXTURE_KINDS) {
        dropCanvas(td[`${kind}TextureCanvas`]); dropUrl(td[`${kind}TextureUrl`]); freed += td[`${kind}TextureBlob`]?.size || 0;
        td[`${kind}TextureCanvas`] = null; td[`${kind}TextureBlob`] = null; td[`${kind}TextureUrl`] = null;
      }
      // (the land cover's grid too: each chunk has its own part on disk)
      if (td.landCover?.grid) { freed += td.landCover.grid.byteLength || 0; td.landCover = { ...td.landCover, grid: null }; }
      // (a collection now, where the runtime offers one: the desktop runner starts with it)
      try { globalThis.gc?.(); } catch { /* none */ }
      log(`the map's heights, land cover and textures let go (${(freed / 2 ** 30).toFixed(2)} GB): every chunk reads its own part from disk`);
    }
  }
  const restore = (c) => restoreChunkInput(work, td, c);

  // Several chunks at a time (the desktop: pool, helper processes that open the chunk store as guests,
  // services/chunkGuest.js): what they need of the level kept in the store first
  let helpers = null;
  if (pool && work && layout.length > 1) {
    try {
      const kept = await saveGuestPlans(work, { td, options, layout, W, mpp, center, levelName, waterMeta, tdMin, log });
      if (kept.ok) helpers = pool; else log(`helper processes: not used (${kept.why}); the chunks are made one at a time`);
    } catch (e) { if (e?.name === 'ChunkStoreTakenError') throw e; log(`helper processes: not used (their plans could not be kept: ${e?.message || e}); the chunks are made one at a time`); }
  } else if (pool) log(`helper processes: not used (${layout.length > 1 ? 'no chunk store on disk' : 'one chunk'})`);

  // (exportChunked lets a finished chunk's heights go once no later chunk can reach them: two margins)
  const overlap = 2 * (margin ?? SQUARE_MARGIN_PX);
  return exportChunked({
    JSZip, W, H: W, center, mpp, levelName, options, levelInfo, onProgress, log, signal, sink, layout, terrain, overlap,
    // (a turned map: its chunks along its own axes)
    angle: isTurned(td.bounds) ? td.bounds.angle : 0,
    work, finishedKeys, pool: helpers,
    // (the level's own terrain for its report: the whole map's, not the first chunk's)
    reportTerrain: { bounds: td.bounds, minHeight: Number(td.minHeight), maxHeight: Number(td.maxHeight), mpp },
    // (a chunk's input goes once its finished result is kept)
    onChunkSaved: work ? (c) => work.dropInput(c.key) : null,
    generateChunk: (c) => (work ? restore(c) : cutter.cut(c)),
    exportChunk: async (ctd, ccenter, copts) => { try { return await exportChunk(ctd, ccenter, { ...copts, levelWater: waterFor(ctd) }); } finally { cutter.done(ctd); } },
  });
}
