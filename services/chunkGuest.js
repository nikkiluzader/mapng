// A square map's chunks made several at a time (refs/output/chunked-pipeline-plan.md "Parallel on the desktop").
// The level's own process cuts every chunk's input into the chunk store, makes the level's plans (water, long
// tunnels, the bridge survey, the regional look) and keeps what a helper process needs of them in the store
// (saveGuestPlans). A helper opens the store as a guest (openChunkGuest) and makes the chunks it is given with the
// same call the level's own process uses (services/chunkedExport.js produceChunk), so a chunk comes out the same
// wherever it is made. It keeps each finished chunk in the store; the level's process reads them back and merges.
import { createChunkWork } from './chunkWork.js';
import { levelLattice } from './chunkLayout.js';
import { produceChunk, chunkResultRecord } from './chunkedExport.js';
import { chunksTouch, waveOf } from './chunkWaves.js';
import { unpackLevelTunnels } from './levelTunnelPlan.js';
import { surveyForChunk } from './beamngLidarDecks.js';
import { restoreChunkInput, chunkWaterFor } from './squareChunks.js';

const FEATURES_PER_FILE = 20000;
// (the run's own plumbing and the plans handed over in their own form)
const NOT_HANDED = new Set(['onProgress', 'zipSink', 'signal', 'stepCache', 'chunkWork', 'chunkPool', 'releaseMap', 'levelTunnels', 'levelLidarFor', 'buildingTexturePack']);
// (a chunk's own part of these is read from its input: services/squareChunks.js restoreChunkInput)
const FROM_INPUT = new Set(['osmFeatures', 'heightMap', 'landCover', 'satelliteTextureUrl', 'satelliteBlob', 'paintedTextureBlob', 'paintedPaintLayerBlob',
  'osmTextureCanvas', 'osmTextureBlob', 'osmTextureUrl', 'gameTextureCanvas', 'gameTextureBlob', 'gameTextureUrl', 'hybridTextureCanvas', 'hybridTextureBlob', 'hybridTextureUrl']);

/** The first thing in a value that plain data cannot carry (a function, a picture, a canvas), as its path; null when none. */
export function notPlain(v, path = '') {
  if (v == null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return null;
  if (typeof v === 'function' || typeof v === 'symbol' || typeof v === 'bigint') return path || '(value)';
  if (ArrayBuffer.isView(v)) return v instanceof DataView ? path : null;   // (typed arrays are kept as such: the store's JSON)
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) { const bad = notPlain(v[i], `${path}[${i}]`); if (bad) return bad; } return null; }
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return path || '(value)';
  for (const [k, x] of Object.entries(v)) { const bad = notPlain(x, path ? `${path}.${k}` : k); if (bad) return bad; }
  return null;
}

/** A survey (services/lidarDecks.js prepareSurvey) as a record of plain data and one array of its points. */
function packSurvey(survey) {
  if (!survey || survey.skipped || !survey.grid?.grid) return { skipped: survey?.skipped || 'none', points: null };
  const pts = new Float64Array(survey.grid.count * 4); const cells = []; let n = 0;
  for (const [key, b] of survey.grid.grid) { cells.push([key, b.length]); pts.set(b, n); n += b.length; }
  const { grid, result, ...rest } = survey; void grid; void result;
  return { skipped: null, cell: survey.grid.cell, count: survey.grid.count, cells: JSON.stringify(cells), rest: notPlain(rest) ? null : rest, points: pts };
}
function unpackSurvey(rec) {
  if (!rec || rec.skipped || !rec.points) return rec?.skipped ? { skipped: rec.skipped } : null;
  const cell = rec.cell; const grid = new Map(); let n = 0;
  for (const [key, len] of JSON.parse(rec.cells)) { grid.set(key, Array.from(rec.points.subarray(n, n + len))); n += len; }
  // (the lookup as services/lidarDecks.js pointGrid makes it)
  const near = (x, y, r, fn) => {
    for (let gx = Math.floor((x - r) / cell); gx <= Math.floor((x + r) / cell); gx++) {
      for (let gy = Math.floor((y - r) / cell); gy <= Math.floor((y + r) / cell); gy++) {
        const b = grid.get(`${gx},${gy}`);
        if (!b) continue;
        for (let j = 0; j < b.length; j += 4) if (Math.hypot(b[j] - x, b[j + 1] - y) <= r) fn(b[j], b[j + 1], b[j + 2], b[j + 3]);
      }
    }
  };
  return { ...(rec.rest || {}), grid: { count: rec.count, cell, grid, near } };
}

/**
 * What helper processes need of the level, kept in the chunk store. Returns { ok: true } or { ok: false, why }
 * (something a helper cannot be handed: the chunks are then made one at a time, as without helpers).
 * td: the map (its big arrays may be gone: every chunk's input is in the store); options: the options every chunk
 * is exported with (the level's plans in them); layout: the chunks.
 */
export async function saveGuestPlans(work, { td, options, layout, W, mpp, center, levelName, waterMeta, tdMin, log = () => {} }) {
  const map = {};
  for (const [k, v] of Object.entries(td)) {
    if (FROM_INPUT.has(k) || v === undefined) continue;
    const bad = notPlain(v, k);
    if (bad) return { ok: false, why: `the map's ${bad} cannot be handed to a helper process` };
    // (a big array nobody expected: as JSON it would be many times its size)
    if (ArrayBuffer.isView(v) && v.length > 1 << 20) return { ok: false, why: `the map's ${k} is too big to hand to a helper process` };
    map[k] = v;
  }
  const opts = {};
  for (const [k, v] of Object.entries(options)) {
    if (NOT_HANDED.has(k) || v === undefined) continue;
    const bad = notPlain(v, k);
    if (bad) return { ok: false, why: `the option ${bad} cannot be handed to a helper process` };
    opts[k] = v;
  }
  const features = td.osmFeatures || [];
  const bad = notPlain(features.length ? [features[0], features[features.length - 1]] : [], 'osmFeatures');
  if (bad) return { ok: false, why: `the map data (${bad}) cannot be handed to a helper process` };
  let bytes = 0; let files = 0;
  for (let i = 0; i < features.length; i += FEATURES_PER_FILE, files++) {
    bytes += await work.putPlan(`features_${files}`, { from: i, json: JSON.stringify(features.slice(i, i + FEATURES_PER_FILE)) });
  }
  const survey = options.levelLidarFor?.survey || null;
  if (options.levelLidarFor && !survey) return { ok: false, why: 'the bridge survey cannot be handed to a helper process' };
  if (survey) bytes += await work.putPlan('survey', packSurvey(survey));
  const tunnels = options.levelTunnels?.pack ? options.levelTunnels.pack() : null;
  if (options.levelTunnels && !tunnels) return { ok: false, why: 'the long tunnels\' plan cannot be handed to a helper process' };
  await work.putMeta('guest', {
    W, mpp, center, levelName, tdMin, map, options: opts, featureFiles: files, features: features.length, tunnels, survey: !!survey,
    water: waterMeta || null,
    layout: layout.map((c) => ({ key: c.key, a: c.a, b: c.b, x0: c.x0, y0: c.y0, size: c.size, core: c.core, area: c.area })),
  });
  log(`helper processes: the level's plans kept for them (${features.length} map feature(s) in ${files} file(s), ${tunnels ? `${tunnels.tunnels.length + tunnels.short.length} tunnel(s) planned` : 'no tunnel plan'}, ${survey ? `the bridge survey's ${survey.grid?.count ?? 0} point(s)` : 'no bridge survey'}; ${(bytes / 2 ** 20).toFixed(0)} MB)`);
  return { ok: true };
}

/**
 * The store opened by a helper process: { chunks, run(key) -> { ms, bytes } }. backend: the store's (the same folder
 * the level's process writes); exportChunk(terrainData, center, options): the one-grid export.
 */
export async function openChunkGuest({ backend, exportChunk, log = () => {} }) {
  const work = createChunkWork(backend, { guest: true, log });
  const g = await work.getMeta('guest');
  if (!g) throw new Error('the chunk store holds no plans for a helper process');
  const features = [];
  for (let i = 0; i < g.featureFiles; i++) {
    const rec = await work.getPlan(`features_${i}`);
    if (!rec?.json) throw new Error(`the map data's part ${i + 1} of ${g.featureFiles} is missing from the chunk store`);
    for (const f of JSON.parse(rec.json)) features.push(f);
  }
  if (features.length !== g.features) throw new Error(`the map data read back has ${features.length} feature(s), the level has ${g.features}`);
  const td = { ...g.map, osmFeatures: features };
  const survey = g.survey ? unpackSurvey(await work.getPlan('survey')) : null;
  const options = {
    ...g.options,
    ...(g.tunnels ? { levelTunnels: unpackLevelTunnels(g.tunnels) } : {}),
    ...(survey ? { levelLidarFor: (off) => surveyForChunk(survey, off) } : {}),
  };
  // (rows of the full width, as services/chunkLayout.js squareChunkLayout gives a square map's chunks)
  const layout = g.layout.map((c) => { const runs = new Array(c.size); for (let y = 0; y < c.size; y++) runs[y] = [y, 0, c.size]; return { ...c, runs }; });
  const L = levelLattice(g.center, g.mpp, g.W, g.W, g.map?.bounds?.angle && g.map?.bounds?.frame ? g.map.bounds.angle : 0);
  const waterFor = chunkWaterFor({ waterMeta: g.water, tdMin: g.tdMin });
  const ctx = {
    L, chunks: layout, mpp: g.mpp, W: g.W, H: g.W, center: g.center, levelName: g.levelName, options, terrain: true, signal: null,
    generateChunk: (c) => restoreChunkInput(work, td, c),
    exportChunk: async (ctd, ccenter, copts) => {
      try { return await exportChunk(ctd, ccenter, { ...copts, levelWater: waterFor(ctd) }); } finally {
        if (ctd?.satelliteTextureUrl) { try { URL.revokeObjectURL(ctd.satelliteTextureUrl); } catch { /* not a blob address */ } }
      }
    },
  };
  log(`helper process: the level's plans read (${layout.length} chunk(s), ${features.length} map feature(s)${g.tunnels ? ', the long tunnels\' plan' : ''}${survey ? ', the bridge survey' : ''})`);
  return {
    chunks: layout,
    async run(key, { onProgress = () => {} } = {}) {
      const c = layout.find((q) => q.key === key);
      if (!c) throw new Error(`no chunk ${key} in this level`);
      const t0 = Date.now();
      // (what it takes its seams from: the chunks of the waves before it that touch it, finished and kept by then)
      const finished = [];
      for (const f of layout) {
        if (f === c || !chunksTouch(f, c) || waveOf(f) >= waveOf(c)) continue;
        const rec = await work.getResultFields(f.key, ['finalHeights', 'finalRoads', 'finalRivers']);
        if (!rec?.finalHeights) throw new Error(`chunk ${f.key}, which chunk ${key} takes its seam from, is not in the chunk store`);
        finished.push({ key: f.key, x0: f.x0, y0: f.y0, size: f.size, core: f.core, runs: f.runs, heights: rec.finalHeights, roads: rec.finalRoads || [], rivers: rec.finalRivers || [], off: L.chunkOffsetM(f) });
      }
      const { res } = await produceChunk(ctx, c, finished, { onProgress });
      if (!Number.isFinite(Number(res?.finalMinHeight))) throw new Error('the export gave no lowest height for it');
      if (!res.finalLayers) throw new Error('the export gave no material layers');
      const bytes = typeof res.blob?.arrayBuffer === 'function' ? await res.blob.arrayBuffer() : res.blob;
      const kept = await work.putResult(key, chunkResultRecord(res, bytes), null);
      return { ms: Date.now() - t0, bytes: kept };
    },
  };
}
