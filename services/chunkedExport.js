// A chunked level, start to end (refs/output/chunked-pipeline-plan.md): the footprint's chunks generated and exported
// one at a time (memory: one chunk), each keeping its core, each blending its ground toward its finished neighbours
// along their shared edges (the seams meet exactly: the export's whole-road steps differ by up to ~0.8 m between two
// chunks' views of the same overlap), then merged into one level (services/chunkMerge.js).
import { chunkLayout, levelLattice, CHUNK_PX, OVERLAP_PX } from './chunkLayout.js';
import { createChunkMerger } from './chunkMerge.js';
import { seamRoadLookup } from './chunkSeamRoads.js';
import { seamRiverLookup } from './chunkSeamRivers.js';
import { chunkWaves, chunksTouch } from './chunkWaves.js';

export const SEAM_EASE_PX = 64;

/** Row runs [[y, x0, x1]...] as spans per row. */
function runsByRow(runs, size) {
  const rows = new Array(size);
  for (const [y, p, q] of runs) (rows[y] ||= []).push([p, q]);
  return rows;
}   // a chunk's ground eases from a finished neighbour's heights to its own over this

/**
 * A chunk's seam blend: { target, weight } (Float32Array size x size, rows from the north) from its finished
 * neighbours, or null when none touches it. A pixel's weight is 1 inside a neighbour's core and falls to 0 at
 * SEAM_EASE_PX from it; its target is the neighbours' final heights there, the nearer a neighbour's core the more
 * it counts (at its core's edge it alone).
 */
export function seamBlendFor(chunk, finished, ease = SEAM_EASE_PX) {
  const N = chunk.size; const near = [];
  for (const f of finished) {
    const ox0 = Math.max(chunk.x0, f.x0); const ox1 = Math.min(chunk.x0 + N, f.x0 + f.size);
    const oy0 = Math.max(chunk.y0, f.y0); const oy1 = Math.min(chunk.y0 + N, f.y0 + f.size);
    if (ox1 > ox0 && oy1 > oy0) near.push(f);
  }
  if (!near.length) return null;
  const target = new Float32Array(N * N).fill(NaN); const weight = new Float32Array(N * N);
  const sum = new Float64Array(N * N); const wsum = new Float64Array(N * N);
  for (const f of near) {
    const [cx0, cy0, cx1, cy1] = f.core;
    // (only the neighbour's footprint holds surveyed ground: outside it Generate only fills)
    const rows = f.runs ? runsByRow(f.runs, f.size) : null;
    const inFoot = (lx, ly) => { if (!rows) return true; const l = rows[ly]; if (!l) return false; for (const [p, q] of l) if (lx >= p && lx < q) return true; return false; };
    for (let r = 0; r < N; r++) {
      const gy = chunk.y0 + r; if (gy < f.y0 || gy >= f.y0 + f.size) continue;
      for (let c = 0; c < N; c++) {
        const gx = chunk.x0 + c; if (gx < f.x0 || gx >= f.x0 + f.size) continue;
        // (Chebyshev distance to the neighbour's core)
        const d = Math.max(cx0 - gx, gx - (cx1 - 1), cy0 - gy, gy - (cy1 - 1), 0);
        // (the shared edge's own points (d <= 1) are both chunks': exactly the neighbour's)
        const w = Math.max(0, 1 - Math.max(0, d - 1) / ease); if (!(w > 0)) continue;
        if (!inFoot(gx - f.x0, gy - f.y0)) continue;
        const h = f.heights[(gy - f.y0) * f.size + (gx - f.x0)]; if (!Number.isFinite(h)) continue;
        // (where several finished chunks reach a point, the one nearest its own kept part counts for most, and at
        // its kept part's edge for all: an even mix let a neighbour's margin copy pull the ground off the keeper's
        // at a corner of four chunks, 0.6 to 2 m)
        const share = w / (1 - w + 1e-4);
        const k = r * N + c; sum[k] += h * share; wsum[k] += share; if (w > weight[k]) weight[k] = w;
      }
    }
  }
  for (let k = 0; k < N * N; k++) if (wsum[k] > 0) target[k] = sum[k] / wsum[k];
  return { target, weight };
}

// One line of a chunk's report for the level's own: its heights, time and any warning it gave.
/** A chunk report's lines that hold for the whole level: the app, the elevation and how the terrain was made. */
const LEVEL_FACT_RE = /^- (MapNG build|Session config \(paste into MapNG\)|Requested resolution|Source processing resolution used|Turned|Elevation source used|Source GeoTIFF source|Terrain choice|Base texture|Terrain shaping at export \(master\)|Raw terrain at data generation|Include trees\/bushes|Forest density|Roads follow the lidar survey's slope|View distance):/;
export function chunkLevelFacts(text) {
  return String(text || '').split('\n').filter((l) => LEVEL_FACT_RE.test(l)).slice(0, 20);
}

export function chunkReportLine(text) {
  const pick = (re) => (String(text).match(re) || [])[1]?.trim();
  const parts = [];
  const range = pick(/^- Height range min\/max: (.+)$/m); if (range) parts.push(`heights ${range}`);
  const time = pick(/^- Processing time before ZIP compression: (.+)$/m); if (time) parts.push(time);
  const warn = pick(/^- Terrain sample warning: (.+)$/m); if (warn && warn !== 'none') parts.push(`warning: ${warn}`);
  return parts.join(', ') || 'report kept';
}

/** What a finished chunk keeps in the chunk store (services/chunkWork.js): its level zip and what the merge and the later chunks' seams take from it. */
export function chunkResultRecord(res, bytes) {
  return {
    zip: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), report: typeof res.report === 'string' ? res.report : '',
    finalHeights: res.finalHeights || null, finalLayers: res.finalLayers || null, finalMaterialNames: res.finalMaterialNames || null,
    finalMinHeight: res.finalMinHeight, finalRoads: res.finalRoads || [], finalRivers: res.finalRivers || [], structureChecks: res.structureChecks || null,
  };
}

/**
 * One chunk made: generated (cut from the map, or read back from the chunk store) and exported with what it takes
 * from the finished chunks that touch it: the seam blend, their solved road heights, their planned river surfaces.
 * The same call in the level's own process and in a helper process (services/chunkGuest.js), so a chunk comes out
 * the same wherever it is made.
 * ctx: { L (levelLattice), chunks (the layout), mpp, W, H, center, levelName, options, terrain (truthy: one real
 * terrain), generateChunk, exportChunk, signal }; finished: [{ key, x0, y0, size, core, runs, heights, roads,
 * rivers, off }]. Returns { res, seamBlend }.
 */
export async function produceChunk(ctx, c, finished, { onProgress = () => {} } = {}) {
  const { L, chunks, mpp, W, H, center, levelName, options, terrain, generateChunk, exportChunk, signal } = ctx;
  const k = chunks.findIndex((q) => q.key === c.key);
  // (a failure says which chunk it was in, and at which step: one of many, each minutes long)
  const inChunk = async (what, run) => {
    try { return await run(); } catch (e) {
      if (e?.name === 'AbortError') throw e;
      const err = new Error(`Chunk ${c.key} (${k + 1} of ${chunks.length}), ${what}: ${e?.message || e}`); err.cause = e; err.chunk = c.key; throw err;
    }
  };
  const off = L.chunkOffsetM(c);
  // (only the finished chunks that touch this one: the others have nothing in its window)
  // (... in the layout's order, whatever order they were finished in: where several reach a point their heights
  // are summed, and a sum's last digits follow its order)
  const at = new Map(chunks.map((q, i) => [q.key, i]));
  finished = finished.filter((f) => chunksTouch(f, c)).sort((p, q) => at.get(p.key) - at.get(q.key));
  onProgress({ chunk: k + 1, of: chunks.length, step: 'generate' });
  const td = await inChunk('generating it from the cache', () => generateChunk(c, { bounds: L.chunkBounds(c), center: L.chunkCenter(c) }));
  const seamBlend = seamBlendFor(c, finished);
  // (the finished chunks' solved road heights, in this chunk's own metres: held in the seam's band)
  const seamRoads = seamBlend && options.seamRoadPins !== false ? seamRoadLookup(finished.filter((f) => f.roads?.length).map((f) => ({ key: f.key, roads: f.roads, owns: (x, y) => { const gx = c.x0 + c.size / 2 + x / mpp; const gy = c.y0 + c.size / 2 - y / mpp; return gx >= f.core[0] && gx <= f.core[2] && gy >= f.core[1] && gy <= f.core[3]; }, dx: f.off.x - off.x, dy: f.off.y - off.y }))) : null;
  // (and the river surfaces they planned: taken where this chunk's rivers meet them, services/chunkSeamRivers.js)
  const seamRivers = seamRiverLookup(finished.filter((f) => f.rivers?.length).map((f) => ({ key: f.key, rivers: f.rivers, dx: f.off.x - off.x, dy: f.off.y - off.y, owns: (x, y) => { const gx = c.x0 + c.size / 2 + x / mpp; const gy = c.y0 + c.size / 2 - y / mpp; return gx >= f.core[0] && gx <= f.core[2] && gy >= f.core[1] && gy <= f.core[3]; } })));
  signal?.throwIfAborted?.();
  onProgress({ chunk: k + 1, of: chunks.length, step: 'export' });
  const res = await inChunk('exporting it', () => exportChunk(td, L.chunkCenter(c), {
    ...options, levelName: `${levelName}_c${c.key}`, previewTitle: options.levelName || levelName,
    ...(terrain ? { groundAsModels: false, levelTerrainChunk: true } : { groundAsModels: true, groundShape: { size: c.size, runs: c.runs } }),
    chunkCore: [c.core[0] - c.x0, c.core[1] - c.y0, c.core[2] - c.x0, c.core[3] - c.y0],
    seamBlend, seamRoads, seamRivers, keepFinalHeights: true, levelCenter: center, chunkOffsetM: off, levelSizeM: Math.max(W, H) * mpp,
  }));
  return { res, seamBlend };
}

/**
 * The chunked level: { zip (JSZip), chunks: [{ key, ms }], log }. footprint: rects or { runs } on the level's W x H
 * grid around `center` at `mpp`; generateChunk(chunk, { bounds, center }) -> terrainData (the chunk's square, from the
 * cache: the export never downloads); exportChunk(terrainData, center, options) -> the export's result (blob,
 * finalHeights, finalMinHeight); options: the export's options for every chunk.
 */
export async function exportChunked({ JSZip, footprint, W, H, center, mpp, levelName, generateChunk, exportChunk, options = {}, size = CHUNK_PX, overlap = OVERLAP_PX, levelInfo = null, onProgress = () => {}, log = () => {}, signal = null, sink = null, layout = null, terrain = null, angle = 0, work = null, finishedKeys = null, onChunkSaved = null, reportTerrain = null, pool = null }) {
  const L = levelLattice(center, mpp, W, H, angle);
  // (layout: chunks laid out by the caller, a square map's (services/chunkLayout.js squareChunkLayout), cut from the
  // finished map by generateChunk; terrain: the level gets one real terrain from every chunk's core
  // (services/chunkMerge.js terrain mode), so each chunk exports its ground as terrain, not models)
  const chunks = layout || chunkLayout(footprint, W, H, { size, overlap });
  if (layout) log(`${chunks.length} chunk(s) over a ${W} x ${H} map (windows ${[...new Set(chunks.map((c) => c.size))].join(', ')} px; cores ${[...new Set(chunks.map((c) => `${c.core[2] - c.core[0]} x ${c.core[3] - c.core[1]}`))].join(', ')})${terrain ? '; one real terrain' : ''}`);
  else log(`${chunks.length} chunk(s) of ${size} px (overlap ${overlap}) over a ${W} x ${H} footprint grid`);
  const finished = []; const times = []; const reports = []; const lines = []; const checks = {}; const levelFacts = [];
  const say = (m) => { lines.push(m); log(m); };
  // (each chunk goes into the level as soon as it is exported, and its zip is let go: services/chunkMerge.js
  // createChunkMerger. The sink is the caller's streamed zip (services/zipStreamWriter.js, ZIP64 when needed) or,
  // without one, a JSZip returned as before)
  const own = sink ? null : new JSZip();
  const out = sink || { put: (p, d) => { own.file(p, d); }, has: (p) => !!own.file(p) };
  const bounds = L.bounds;
  if (bounds.angle) log(`a turned level (${bounds.angle} degrees): every chunk is cut and laid out along the level's own axes`);
  const merger = createChunkMerger(out, levelName, { log: say, bounds, levelInfo, sizeM: [W * mpp, H * mpp], terrain });
  // (work: the chunk store (services/chunkWork.js): every finished chunk kept on disk, and the ones a run that
  // stopped had finished (finishedKeys) read back from it, not exported again)
  const done = finishedKeys || new Set();
  if (work && done.size) log(`resuming: ${done.size} of ${chunks.length} chunk(s) were finished by the run that stopped; they are read back, not exported again`);
  // The order: four waves by (column mod 2, row mod 2) (services/chunkWaves.js). In a wave no two chunks touch, and
  // each takes its seams from the waves before it, so a wave's chunks can be made at the same time (pool: the
  // desktop's helper processes) and the level comes out the same however many are made at once. A free layout (a
  // footprint's chunks, no columns and rows): the order given, one at a time.
  const waves = chunkWaves(chunks);
  const numberOf = new Map(chunks.map((c, i) => [c.key, i]));
  const ctx = { L, chunks, mpp, W, H, center, levelName, options, terrain, generateChunk, exportChunk, signal };
  const pooled = new Set(); const doneKeys = new Set();
  if (waves.length < chunks.length) log(`order: ${waves.length} wave(s) of ${waves.map((w) => w.length).join(', ')} chunk(s); in a wave no two chunks touch${pool ? '' : '; one at a time here'}`);
  for (const wave of waves) {
    // (several at a time: the wave's chunks still to make go to the pool, which keeps each in the chunk store; the
    // loop below then reads them back in order, as it reads a stopped run's)
    const todo = wave.filter((c) => !done.has(c.key));
    const atOnce = pool && work && todo.length > 1 ? Math.min(todo.length, Math.max(1, Number(await pool.size({ chunkPx: todo[0].size, waveMost: todo.length })) || 1)) : 1;
    if (atOnce > 1) {
      log(`wave of ${wave.length}: ${todo.length} chunk(s) to make, ${atOnce} at a time in helper processes (${pool.why || 'the pool\'s size'})`);
      const t0 = Date.now(); let next = 0; let failed = null; const running = new Set();
      const report = () => onProgress({ step: 'pool', chunks: [...running].map((key) => numberOf.get(key) + 1).sort((a, b) => a - b), of: chunks.length, atOnce });
      const lane = async () => {
        while (!failed && next < todo.length) {
          const c = todo[next++]; const k = numberOf.get(c.key); const t1 = Date.now();
          signal?.throwIfAborted?.();
          running.add(c.key); report();
          try {
            await pool.run(c.key, { number: k + 1, of: chunks.length });
            done.add(c.key); pooled.add(c.key);
            await work.markFinished(done);
            await onChunkSaved?.(c);
            running.delete(c.key);
            onProgress({ chunk: k + 1, of: chunks.length, step: 'done', ms: Date.now() - t1, pooled: true });
            report();
          } catch (e) {
            running.delete(c.key);
            if (!failed) { failed = e?.name === 'AbortError' || e?.name === 'ChunkStoreTakenError' ? e : Object.assign(new Error(`Chunk ${c.key} (${k + 1} of ${chunks.length}), exporting it in a helper process: ${e?.message || e}`), { cause: e, chunk: c.key }); }
          }
        }
      };
      await Promise.all(Array.from({ length: atOnce }, lane));
      if (failed) { await pool.stop?.(); throw failed; }
      say(`wave of ${wave.length}: ${todo.length} chunk(s) made ${atOnce} at a time in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    }
    for (const c of wave) {
      const k = numberOf.get(c.key); const t0 = Date.now();
      signal?.throwIfAborted?.();
      const chunkLevel = `${levelName}_c${c.key}`;
      const off = L.chunkOffsetM(c);
      let res = null; let seamBlend = null; let reused = false;
      if (work && done.has(c.key)) {
        const rec = await work.getResult(c.key).catch((e) => { log(`chunk ${c.key}: its kept result could not be read (${e?.message || e}); exported again`); return null; });
        if (rec?.zip) {
          res = { blob: rec.zip, report: rec.report || '', finalHeights: rec.finalHeights, finalLayers: rec.finalLayers, finalMaterialNames: rec.finalMaterialNames, finalMinHeight: rec.finalMinHeight, finalRoads: rec.finalRoads || [], finalRivers: rec.finalRivers || [], structureChecks: rec.structureChecks || null };
          reused = true;
          if (!pooled.has(c.key)) onProgress({ chunk: k + 1, of: chunks.length, step: 'reused' });
        } else { done.delete(c.key); pooled.delete(c.key); }
      }
      if (!res) {
        ({ res, seamBlend } = await produceChunk(ctx, c, finished, { onProgress }));
      }
      // (the merge sets every chunk at its own height from this: without it a chunk would sit hundreds of metres off)
      if (!Number.isFinite(Number(res?.finalMinHeight))) throw new Error(`Chunk ${c.key} (${k + 1} of ${chunks.length}): the export gave no lowest height for it; the chunks cannot be set at their heights.`);
      // (each chunk's report into the level as it is done, under reports/, and only a line of it kept: holding every
      // chunk's report for one file at the end made 70 MB for 442 chunks, report MR-VYQGBY)
      if (typeof res.report === 'string' && res.report) {
        await out.put(`levels/${levelName}/reports/chunk_${c.key}.md`, res.report);
        reports.push({ key: c.key, line: chunkReportLine(res.report) });
        // (what holds for the whole level, from the first chunk's report: where the elevation came from, how the
        // terrain was made and what the roads follow. The level's own report held none of it: "is this lidar or
        // the 30 m fallback?" could not be answered from it, mcct's report of 2026-12-17)
        if (!levelFacts.length) levelFacts.push(...chunkLevelFacts(res.report));
      }
      finished.push({ key: c.key, x0: c.x0, y0: c.y0, size: c.size, core: c.core, runs: c.runs, heights: res.finalHeights, roads: res.finalRoads || [], rivers: res.finalRivers || [], off });
      doneKeys.add(c.key);
      // (a finished chunk's heights are needed only while a chunk that touches it is still to make)
      for (let i = finished.length - 1; i >= 0; i--) {
        const f = finished[i];
        if (!chunks.some((q) => !doneKeys.has(q.key) && chunksTouch(q, f))) finished.splice(i, 1);
      }
      // (a Blob in the browser; JSZip in Node reads its bytes)
      const bytes = typeof res.blob?.arrayBuffer === 'function' ? await res.blob.arrayBuffer() : res.blob;
      if (terrain && !res.finalLayers) throw new Error(`Chunk ${c.key} (${k + 1} of ${chunks.length}): the export gave no material layers; the level's terrain cannot be written.`);
      // (kept before it goes into the level: a run that stops after this reads it back)
      if (work && !reused) {
        try {
          done.add(c.key);
          const kept = await work.putResult(c.key, chunkResultRecord(res, bytes), done);
          say(`chunk ${c.key}: kept on disk for a resume (${(kept / 2 ** 20).toFixed(1)} MB)`);
          await onChunkSaved?.(c);
        } catch (e) { if (e?.name === 'ChunkStoreTakenError') throw e; done.delete(c.key); log(`chunk ${c.key}: could not be kept on disk (${e?.message || e}); a run that stops would export it again`); }
      }
      await merger.add({
        zip: await JSZip.loadAsync(bytes), key: c.key, levelName: chunkLevel, offsetM: off, minHeight: res.finalMinHeight,
        ...(terrain ? { win: { x0: c.x0, y0: c.y0, size: c.size }, core: c.core, heights: res.finalHeights, layers: res.finalLayers, materialNames: res.finalMaterialNames } : {}),
      });
      if (res.structureChecks) checks[c.key] = res.structureChecks;
      times.push({ key: c.key, ms: Date.now() - t0 });
      if (!pooled.has(c.key)) onProgress({ chunk: k + 1, of: chunks.length, step: 'done', ms: Date.now() - t0, reused });
      say(`chunk ${c.key} (${k + 1}/${chunks.length}): ${((Date.now() - t0) / 1000).toFixed(1)} s${pooled.has(c.key) ? ', made in a helper process and read back' : reused ? ', read back from the run that stopped' : ''}${seamBlend ? ', seam blended toward finished neighbours' : ''}`);
    }
  }
  signal?.throwIfAborted?.();
  onProgress({ step: 'merge' });
  await merger.finish();
  // The level's own report: what the level is, how it was put together (the lines above), then every chunk's report.
  // (The merged zip used to hold the first chunk's report as if it were the level's.)
  const report = [
    `# MapNG export report: ${levelName} (built in ${chunks.length} chunks)`,
    '',
    `A level of ${W} x ${H} squares at ${mpp} m, built as ${chunks.length} chunks of ${size} squares (${overlap} shared with each neighbour) and merged. Each chunk's own report is in the level's reports folder (reports/chunk_<key>.md), one line of each below; the map data bundled in this level (mapng_source) is the first chunk's.`,
    '',
    ...(levelFacts.length ? ['## The whole level (as the first chunk\'s report has it)', '', ...levelFacts, ''] : []),
    '## How the chunks were put together',
    '',
    ...lines.map((l) => `- ${l}`),
    '',
    '## The chunks',
    '',
    ...reports.map((r) => `- ${r.key}: ${r.line} (reports/chunk_${r.key}.md)`),
    '',
  ].join('\n');
  await out.put(`levels/${levelName}/export_report.md`, report);
  // The report as data (export_report.json: every check, and the map data the level was built from): the level's own,
  // from the first chunk's (the map data is the whole map's in every chunk), with every chunk's structure checks.
  let reportJson = null;
  try {
    const j = await merger.takeReportJson();
    if (j) {
      const { chunkCore, seamBlend, seamRoads, seamRivers, chunkOffsetM, levelCenter, levelSizeM, levelWater, groundShape, ...levelOptions } = j.options || {};
      void chunkCore; void seamBlend; void seamRoads; void seamRivers; void chunkOffsetM; void levelCenter; void levelSizeM; void levelWater; void groundShape;
      reportJson = JSON.stringify({
        ...j, level: levelName, center: { lat: Number(center?.lat), lng: Number(center?.lng) },
        terrain: { ...(j.terrain || {}), width: W, height: H, ...(reportTerrain || {}) },
        options: { ...levelOptions, levelName },
        chunked: { chunks: chunks.length, size, shared: overlap, keys: chunks.map((c) => c.key), note: 'built in chunks and merged; jobLog is the first chunk\'s, every chunk\'s own report is under reports/' },
        processingLog: times.map((t) => ({ step: `chunk ${t.key}`, durationMs: t.ms })),
        structureChecks: { chunks: checks },
        report,
      });
      await out.put(`levels/${levelName}/mapng_source/export_report.json`, reportJson);
      log(`report: the level's export_report.json written (${(reportJson.length / 1048576).toFixed(1)} MB: the map data, ${Object.keys(checks).length} chunk(s)' structure checks)`);
    } else log('report: no export_report.json (the first chunk brought none)');
  } catch (e) { log(`report: the level's export_report.json was not written (${e?.message || e})`); reportJson = null; }
  return { zip: own, chunks: times, report, reportJson, structureChecks: { chunks: checks }, ingameProbes: merger.probes() };
}
