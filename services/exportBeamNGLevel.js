import { frameUV, metresPerDegree } from './mapFrame.js';
import { openTexturePack, textureQuality } from './buildingTexturePackStore.js';
import JSZip from 'jszip';
import { hasShape, footprintTest } from './batchShape.js';
import { padTerrainToSquare } from './padToSquare.js';
import { createZipStreamWriter, memorySink } from './zipStreamWriter.js';
import { zipEntryDate } from './beamngLevelZip.js';
import { getTerrainHeightWorld } from './terrainLookup.js';
import { viewDistanceMeters, fogDensityFor } from './viewDistance.js';
import { planLevelTunnels, tunnelsCutBy, tunnelSystems, verdictWindows, PLAN_JOIN_M } from './levelTunnelPlan.js';
import { chooseRoadNodeSpacing } from './beamngDecalRoads.js';
import { exportDataInputs, prefetchLidarDecks, surveyForChunk, sampleMeanHeight } from './beamngLidarDecks.js';
import { resolveRegionalBiome } from './beamngRegion.js';
import { getBeamNGBiomeById } from './beamngBiomeCatalog.js';
import { buildLevelBackdrop } from './levelBackdrop.js';
import { BEAMNG_EXPORT_SERVICE_LOG, sanitizeLevelId, computeBeamNGTerrainSize, computeSquareSize } from './beamngExportBase.js';
import { squareChunkLayout, SQUARE_CORE_PX, SQUARE_MARGIN_PX } from './chunkLayout.js';
import { exportSquareInChunks, cutMapWindow } from './squareChunks.js';
import { isFootTunnelWay } from './beamngPedestrian.js';
import { prepareCroppedTerrainData } from './cropTerrain.js';
import { createChunkWork, levelFingerprint } from './chunkWork.js';
import { opfsAvailable, opfsChunkBackend } from './chunkWorkOpfs.js';
import { captureConsole } from './beamngExportReport.js';
import { railKindOf } from './railways.js';
import { shouldGenerateDecalRoads } from './beamngRoadStyles.js';
import { exportSetup } from './beamngStageSetup.js';
import { exportContentChoice, exportTerrainFrame, exportRoads } from './beamngStagePrepare.js';
import { exportStructures } from './beamngStageStructures.js';
import {
  exportBaseTexture, exportTerrainMaterials, exportTerrainFile, exportHeightmapPicture, exportThumbnail,
} from './beamngStageTerrain.js';
import {
  exportStreetProps, exportWater, exportFurniture, exportVegetation, exportBundledAssets,
} from './beamngStageObjects.js';
import {
  exportLevelData, exportLevelScript, exportPicturesAndReports, exportLevelAssets, exportCompress,
} from './beamngStageLevelFiles.js';
import { exportSceneTree } from './beamngStageScene.js';

/**
 * The six stages the export card shows (components/ui/StageLoader.vue), each
 * the export phases (beginStep) it covers, in the order they run.
 */
// a level built in pieces: what is decided once for the whole map (water, long tunnels, surveyed decks, the inputs
// saved to disk), the pieces themselves (each cut or generated, then exported), and then the merge and its zip. The
// card shows them as three stages (Preparing, Building the chunks, Packing the level). Reported as 'prepare' and
// 'zip' alone, the card had two tiles and read "Preparing" through nine tenths of the run (user, 2026-12-12).
const CHUNKED_PHASE_WEIGHTS = { prepare: 4, chunks: 86, zip: 10 };
export const EXPORT_STEP_GROUPS = [
  // (downloads: the export's data step still running when the export starts, the app's own phase: ExportPanel.vue)
  { key: 'prepare', members: ['downloads', 'prepare', 'detail', 'lidar'] },
  // (a level built in chunks only: no weight, so not shown, in a one-grid export)
  { key: 'chunks', members: ['chunks'] },
  { key: 'roads', members: ['roads', 'sidewalks', 'props'] },
  { key: 'terrain', members: ['texture', 'materials', 'ter', 'heightmap', 'thumbnail', 'ground', 'backdrop'] },
  { key: 'buildings', members: ['buildings', 'water', 'furniture'] },
  { key: 'nature', members: ['vegetation'] },
  { key: 'package', members: ['assets', 'zip', 'compress'] },
];

export async function exportBeamNGLevel(terrainData, center, options = {}) {
  // a chunked level (services/chunkedGenerate.js): the overview stands for the previews only; every chunk is generated
  // again from the download cache and exported, then the chunks merged into one level
  if (terrainData?.chunked && !Array.isArray(options.chunkCore)) return exportChunkedFromOverview(terrainData, center, options);
  // Every module logs to the console (OSM, roads, bridges, buildings...); the
  // export keeps its share of that for export_report.txt.
  const jobLog = captureConsole();
  try {
    // The structure solver builds bridges, decks and the terrain around them
    // by default; structureSolver: 'v1' keeps today's bridge passes.
    const structureSolver = options.structureSolver ?? 'v2';
    // a rectangular map, or one with a footprint (tiles in step 1): made square for the export, the shape kept to
    // the rectangle or the footprint (services/padToSquare.js)
    if (terrainData && (terrainData.width !== terrainData.height || hasShape(terrainData.footprint)) && !options.groundShape) {
      const padded = await padTerrainToSquare(terrainData, { footprint: terrainData.footprint || null, log: (m) => console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Shape: ${m}.`) });
      terrainData = padded.terrainData;
      if (padded.shape) options = { ...options, groundShape: padded.shape };
      if (padded.padded) center = { lat: (terrainData.bounds.north + terrainData.bounds.south) / 2, lng: (terrainData.bounds.east + terrainData.bounds.west) / 2 };
    }
    // (a shaped level's ground is models: any shape but a full square is no TerrainBlock)
    const shaped = hasShape(options.groundShape);
    // a square map over one chunk's core (2048 px): exported in chunks, one after another, with one real terrain
    // (services/squareChunks.js, refs/output/chunked-pipeline-plan.md "Phase 2"). Not a chunk itself, not a shaped
    // level or ground as models (their ground is no TerrainBlock), and not when the caller asks for one grid
    const N = terrainData ? computeBeamNGTerrainSize(terrainData.width, terrainData.height) : 0;
    if (N > SQUARE_CORE_PX && !Array.isArray(options.chunkCore) && options.squareChunks !== false) {
      if (shaped || options.groundAsModels) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square map of ${N} px: exported as one grid (${shaped ? 'a shaped level' : 'ground as models'} has no TerrainBlock for the chunks to share).`);
      else return await exportSquareFromMap(terrainData, center, { ...options, structureSolver }, N);
    } else if (N > SQUARE_CORE_PX && options.squareChunks === false && !Array.isArray(options.chunkCore)) {
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square map of ${N} px: exported as one grid, not in chunks (Setup > Build big maps in chunks: ${options.chunkMode === 'never' ? 'Never' : options.chunkMode === 'auto' ? 'Automatic, a map of this size fits in one piece here' : 'asked for by the caller'}).`);
    }
    return await runBeamNGLevelExport(terrainData, center, { ...options, structureSolver, ...(shaped ? { groundAsModels: true } : {}) }, jobLog);
  } finally {
    jobLog.restore();
  }
}

/** A chunked level's export (exportBeamNGLevel with an overview that carries `chunked`). */
// (a tunnel shorter than a chunk's margin is seen whole by the chunk that keeps it: only longer ones need the level's line)
const LEVEL_TUNNEL_MIN_M = 100;
async function exportChunkedFromOverview(overview, center, options) {
  const t0 = performance.now();
  const ch = overview.chunked;
  const [{ default: JSZip }, { fetchTerrainData }, { exportChunkedLevel }] = await Promise.all([import('jszip'), import('./terrain.js'), import('./chunkedGenerate.js')]);
  const levelName = sanitizeLevelId(String(options.levelName || '').trim() || `mapng_${ch.center.lat.toFixed(4)}_${ch.center.lng.toFixed(4)}`.replace(/-/g, '_').replace(/\./g, '_'));
  const a = ch.fetchArgs || {};
  // (options.signal, where the caller has one: a cancel stops between chunks and aborts a chunk's reads)
  const fetch = (c, size, o) => fetchTerrainData(c, size, a.includeOSM !== false, !!a.useUSGS, !!a.useGPXZ, !!a.useKRON86, options.gpxzApiKey || options.backdropGpxzApiKey || '', undefined, () => {}, options.signal || undefined, o);
  const onProgress = options.onProgress;
  const n = ch.chunks || 1;
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunked level ${levelName}: ${n} chunk(s) of ${ch.size} px over a ${ch.W} x ${ch.H} footprint grid at ${ch.mpp} m/px; each generated again from the download cache and exported, then merged.`);
  // (a map of tiles generated for its asset files only: Generate fetched the tiles, not the chunks)
  if (ch.prefetched && ch.prefetched.chunks === false) console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Chunked: this map was generated for its asset files, so its chunks were not fetched at Generate: what the tiles' requests did not cover is downloaded now. Generate again with a level chosen to fetch them first.`);
  // The level's long tunnels, planned once from its overview (services/levelTunnelPlan.js): each tunnel that lies
  // whole inside the level gets one line from portal to portal, which every chunk's free ends are taken from.
  let levelTunnels = null;
  try {
    const b = overview.bounds; const inShape = footprintTest(overview);
    const ovMpp = Number(ch.mpp) * (Number(ch.overviewFactor) || 1);
    const plan = planLevelTunnels(overview.osmFeatures || [], {
      center: { lat: (b.north + b.south) / 2, lng: (b.east + b.west) / 2 },
      groundAt: (lat, lng) => { const h = getTerrainHeightWorld(lat, lng, overview); return Number.isFinite(h) ? h + overview.minHeight : null; },
      inLevel: (lat, lng) => { const { u, v } = frameUV(b, lat, lng); return u > 0 && u < 1 && v > 0 && v < 1 && (!inShape || inShape(u, v)); },
      edgeProbeM: 3 * ovMpp, minLength: LEVEL_TUNNEL_MIN_M,
    });
    if (plan.tunnels.length) levelTunnels = plan;
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunked: long tunnels: ${plan.tunnels.length ? `${plan.tunnels.length} planned once for the whole level from its overview (${plan.tunnels.slice(0, 8).map((t) => `${Math.round(t.length)} m, ${t.z0.toFixed(0)} to ${t.z1.toFixed(0)} m`).join('; ')}${plan.tunnels.length > 8 ? '; ...' : ''}): each chunk's end of a tunnel that its grid cuts takes its height from that line` : `none over ${LEVEL_TUNNEL_MIN_M} m lies whole inside the level: each chunk plans the tunnels it sees`}.`);
  } catch (e) { console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Chunked: long tunnels not planned for the whole level (${e?.message || e}); each chunk plans the tunnels it sees.`); }
  // (the level is written as it is built: each piece's files go into the zip as soon as it is exported, ZIP64 when
  // the level passes 65,535 files or 4 GB (services/zipStreamWriter.js). To the desktop runner's file, or to memory
  // for the browser's download. JSZip, which cannot write ZIP64 and held every piece until the end, made a 442-piece
  // level that MapNG's own level list could not read)
  const memory = options.zipSink ? null : memorySink();
  const writer = createZipStreamWriter(options.zipSink || memory, { date: zipEntryDate() });
  const { chunks, report } = await exportChunkedLevel({
    sink: { put: (p, d) => writer.add(p, d), has: (p) => writer.has(p) },
    signal: options.signal || null,
    JSZip, chunked: ch, fetch,
    exportLevel: (td, cc, opts) => exportBeamNGLevel(td, cc, opts),
    // (the view distance from the whole level's width, not a chunk's)
    levelInfo: levelInfoFor(options.viewDistance, Math.max(ch.W, ch.H) * ch.mpp),
    // (each chunk's own steps stay in the log; the progress shows the chunk being made)
    options: { ...options, levelName, levelTunnels, zipSink: undefined, stepCache: null, onProgress: undefined },
    // (the lines the window shows: translated there by services/statusLines.js, statusLines.chunkGenerating / chunkExporting / chunksMerging)
    // (the progress card draws its bar from the phase, the taskbar from pct: both are sent. Without a phase the card
    // stood at 0 % for 70 minutes of a 442-piece level while the taskbar filled. The pieces are the 'prepare' stage,
    // the merge and the zip the 'package' one; the status line says which piece)
    onProgress: (p) => {
      if (p?.step === 'done') return;
      if (p?.chunk) {
        const f = (p.chunk - 1 + (p.step === 'generate' ? 0 : 0.5)) / p.of;
        onProgress?.({ step: `Chunk ${p.chunk} of ${p.of}: ${p.step === 'generate' ? 'generating from the cache' : 'exporting'}…`, pct: Math.round(f * 90), phase: 'chunks', phaseFraction: f, phaseWeights: CHUNKED_PHASE_WEIGHTS });
      } else onProgress?.({ step: 'Merging the chunks into one level…', pct: 92, phase: 'zip', phaseFraction: 0, phaseWeights: CHUNKED_PHASE_WEIGHTS });
    },
    log: (m) => console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunked: ${m}`),
  });
  onProgress?.({ step: 'Writing the level ZIP’s table of contents…', pct: 98, phase: 'zip', phaseFraction: 0.9, phaseWeights: CHUNKED_PHASE_WEIGHTS });
  const written = await writer.finish();
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunked: level ZIP: ${written.files} file(s), ${(written.bytes / 2 ** 20).toFixed(1)} MB${written.zip64 ? ', ZIP64 (over 65,535 files or 4 GB)' : ''}.`);
  const zipBlob = memory ? memory.blob() : null;
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunked level written in ${((performance.now() - t0) / 1000).toFixed(1)} s: ${chunks.map((c) => `${c.key} ${(c.ms / 1000).toFixed(1)} s`).join(', ')}.`);
  onProgress?.({ step: 'Done', pct: 100, elapsedMs: performance.now() - t0 });
  return { blob: zipBlob, filename: `${levelName}.zip`, structureChecks: [], ingameProbes: null, report: report || '', reportJson: null, steps: chunks.map((c) => ({ step: `chunk ${c.key}`, ms: c.ms })), reused: [] };
}

/**
 * A square map over 2048 px exported in chunks (exportBeamNGLevel). Each chunk is cut from the finished map and
 * exported as a map of its own, one after another; the chunks are merged into one level with one terrain. Returns
 * what the one-grid export returns (blob for the browser, or written to options.zipSink).
 */
// The LevelInfo settings that follow the whole level's width, not a chunk's (as services/beamngStageScene.js sets them
// for one grid: the view distance, and the fog that goes with it).
const levelInfoFor = (viewDistance, worldSizeM) => { const m = viewDistanceMeters(viewDistance, worldSizeM); return { visibleDistance: m, fogDensity: fogDensityFor(m) }; };

// A tunnel's approach roads are followed out 300 m (services/beamngTunnelGrading.js TUNNEL_APPROACH_M): a window to
// solve a tunnel whole holds it with this much round it.
const VERDICT_REACH_M = 350;
const VERDICT_MAX_PX = 4096;   // (a window is solved like a small map: one over this is not made)

/**
 * A chunked level's long tunnels, built or left on the ground: decided once for the whole level. A chunk whose grid
 * cuts a tunnel sees one end of it, and the tests that need both ends pass by default there; the chunk then built
 * what the whole map leaves on the ground (Chicago's station tracks, 2026-12-08: bored by one chunk, on the ground
 * in the next and in a map built in one piece, the streets over them carried 8 m up on decks). Each planned tunnel
 * that some chunk's grid cuts is solved once here, whole, by the export's own road and tunnel steps on a window of
 * the map round it (the same steps a map built in one piece runs, stopped after the tunnels). The plan keeps the
 * verdict and the solved line; every chunk follows them (services/beamngTunnelGrading.js).
 */
async function levelTunnelVerdicts(plan, td, { N, mpp, options, levelName, onProgress }) {
  const t0 = performance.now();
  const b = td.bounds; const c = { lat: (b.north + b.south) / 2, lng: (b.east + b.west) / 2 }; const k = metresPerDegree(c.lat);
  // (the plan's metres to the map's own grid, through lat / lng: a turned map's grid is not the plan's axes)
  const px = (p) => { const { u, v } = frameUV(b, c.lat + p.y / k.lat, c.lng + p.x / k.lng); return { x: u * N, y: v * N }; };
  // (only what the export lays: a footpath's tunnel or an underground railway is never solved)
  // (the short ones too, for the verdicts: plan.short)
  const laid = [...plan.tunnels, ...(plan.short || [])].filter((t) => t.drawn);
  const onGrid = laid.map((t) => ({ pts: t.pts.map(px), length: t.length, ref: t }));
  const windows = squareChunkLayout(N).map((ch) => ({ x0: ch.x0, y0: ch.y0, x1: ch.x0 + ch.size, y1: ch.y0 + ch.size }));
  const cutAlone = tunnelsCutBy(onGrid, windows, 3 / mpp);
  // (... and every tunnel that hangs together with one: a branch or a stub is solved with its main line, and a chunk
  // that holds the branch whole but its main line cut decides it otherwise than the whole map. Chicago's station
  // tracks, 2026-12-11: four ways the whole map builds were left by the chunk as "its tunnel was left on the
  // ground", and one the whole map leaves was built there)
  const groups = tunnelSystems(onGrid, PLAN_JOIN_M / mpp);
  const cutGroups = new Set(cutAlone.map((t) => groups[onGrid.indexOf(t)]));
  const cut = onGrid.filter((t, i) => cutGroups.has(groups[i]));
  if (cut.length > cutAlone.length) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: long tunnels: ${cutAlone.length} cut by a chunk's grid; ${cut.length - cutAlone.length} more hang together with one of them (a branch, a stub past a junction) and are decided with it.`);
  if (!cut.length) { console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: long tunnels: none of the ${laid.length} planned that the export lays (of ${plan.tunnels.length}) is cut by a chunk's grid: each is decided by the chunk that sees it whole.`); return; }
  // A map that fits one window is solved whole, once: every tunnel the export lays gets the verdict the map built in
  // one piece gives it, the uncut ones too (a chunk holds those whole, but not always the 300 m of approach road
  // their ends are read from). Windows of a part of the map cut the tunnels that run on past them, as a chunk
  // does: Chicago at 4096 px in three windows left four rail ways on the ground that the whole map builds.
  // A bigger map: windows that each hold whole systems (a main line with its branches and stubs), where one fits.
  let wins;
  if (N <= VERDICT_MAX_PX) { wins = [{ x0: 0, y0: 0, size: N, tunnels: onGrid }]; wins.none = []; }
  else {
    const reach = VERDICT_REACH_M / mpp; const maxM = Math.min(VERDICT_MAX_PX, N);
    const byGroup = new Map();
    for (const t of cut) { const g = groups[onGrid.indexOf(t)]; if (!byGroup.has(g)) byGroup.set(g, []); byGroup.get(g).push(t); }
    const items = []; let apart = 0;
    for (const members of byGroup.values()) {
      const whole = { pts: members.flatMap((t) => t.pts), length: members.reduce((n, t) => n + t.length, 0), members };
      let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
      for (const q of whole.pts) { if (q.x < x0) x0 = q.x; if (q.x > x1) x1 = q.x; if (q.y < y0) y0 = q.y; if (q.y > y1) y1 = q.y; }
      // (a system too wide for one window: its tunnels each in a window of their own, as before)
      if (members.length > 1 && Math.max(x1 - x0, y1 - y0) + 2 * reach > maxM) { apart++; for (const t of members) items.push({ pts: t.pts, length: t.length, members: [t] }); } else items.push(whole);
    }
    const made = verdictWindows(items, { reachM: reach, maxM, lo: 0, hi: N });
    wins = made.map((w) => ({ ...w, tunnels: w.tunnels.flatMap((it) => it.members) }));
    wins.none = (made.none || []).flatMap((it) => it.members);
    if (made.none?.length || apart) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: long tunnels: ${apart} system(s) too wide for one window of ${maxM} px, their tunnels solved in windows of their own; ${made.none?.length || 0} tunnel(s) too long for any window, decided by each chunk.`);
  }
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: long tunnels: ${cut.length} of the ${laid.length} planned that the export lays (${plan.tunnels.length} with footpaths and underground railways) are cut by a chunk's grid${N <= VERDICT_MAX_PX ? '; the map fits one window, so all are decided there' : ''}; solved whole in ${wins.length} window(s) of the map (${wins.map((w) => `${w.size} px at (${w.x0}, ${w.y0}) for ${w.tunnels.length}`).join('; ')})${wins.none.length ? `; ${wins.none.length} too long for a window of ${Math.min(VERDICT_MAX_PX, N)} px (${wins.none.map((t) => `${Math.round(t.length)} m`).join(', ')}): each chunk decides for the part it sees` : ''}.`);
  let made = 0; const lines = [];
  for (let i = 0; i < wins.length; i++) {
    options.signal?.throwIfAborted?.();
    const w = wins[i];
    onProgress?.({ step: `Deciding the long tunnels once for the whole map: area ${i + 1} of ${wins.length}…`, pct: 0, phase: 'prepare', phaseFraction: 0, phaseWeights: CHUNKED_PHASE_WEIGHTS });
    const wtd = cutMapWindow(td, w.x0, w.y0, w.size);
    const wc = { lat: (wtd.bounds.north + wtd.bounds.south) / 2, lng: (wtd.bounds.east + wtd.bounds.west) / 2 };
    // (as a chunk is exported, with no seam and no part of the level's plans; no survey of bridge decks: the tunnels
    // are solved before any deck)
    const res = await exportBeamNGLevel(wtd, wc, {
      ...options, includeBackdrop: false, levelName: `${levelName}_tunnels${i + 1}`, chunkCore: [0, 0, w.size, w.size], groundAsModels: false, levelTerrainChunk: true,
      tunnelVerdictsOnly: true, lidarDecks: false, zipSink: undefined, stepCache: null, onProgress: undefined, chunkWork: undefined, releaseMap: undefined,
    });
    const v = res?.tunnelVerdicts;
    if (!v) { console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: long tunnels: window ${i + 1} gave no verdicts (no roads laid there); its ${w.tunnels.length} tunnel(s) are decided by each chunk.`); continue; }
    const only = w.tunnels.map((t) => t.ref);
    made += plan.setVerdicts({ built: v.built, left: v.left, only, everyWay: N <= VERDICT_MAX_PX });
    for (const t of only) lines.push(`${Math.round(t.length)} m (way ${t.ids.slice(0, 2).join(', ')}${t.ids.length > 2 ? ` and ${t.ids.length - 2} more` : ''}): ${t.verdict ? (t.verdict.built ? `built (${t.verdict.kind})${t.solved ? '' : ', no line from the solve'}` : `left on the ground (${t.verdict.reason})`) : t.mixed ? `built in part by the solve: by way, ${t.ids.filter((id) => plan.wayVerdict(id)?.built).length} built, ${t.ids.filter((id) => plan.wayVerdict(id)?.built === false).length} left on the ground, ${t.ids.filter((id) => !plan.wayVerdict(id)).length} with no answer of their own (each chunk decides those)` : 'no verdict (not a drawn road there)'}`);
  }
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: long tunnels: ${made} of ${wins.reduce((n, w) => n + w.tunnels.length, 0)} tunnel(s) decided for the whole level in ${((performance.now() - t0) / 1000).toFixed(1)} s; every chunk follows: ${lines.join('; ')}.`);
}

async function exportSquareFromMap(terrainData, center, options, N) {
  const t0 = performance.now();
  let td = terrainData;
  // (BeamNG's terrain is a square power of two: the map cut to it first, as the one-grid export does)
  if (td.width !== N || td.height !== N) {
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square map: cropping ${td.width} x ${td.height} to ${N} x ${N} before it is cut in chunks.`);
    td = await prepareCroppedTerrainData({ ...td, exportCropSize: N });
  }
  const levelName = sanitizeLevelId(String(options.levelName || '').trim() || `mapng_${center.lat.toFixed(4)}_${center.lng.toFixed(4)}`.replace(/-/g, '_').replace(/\./g, '_'));
  const onProgress = options.onProgress;
  const n = squareChunkLayout(N).length;
  const mpp = computeSquareSize(td);
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square map ${N} x ${N} at ${mpp} m/px: ${n} chunk(s) of up to ${SQUARE_CORE_PX + 2 * SQUARE_MARGIN_PX} px, each cut from the map and exported one after another, then merged into one level with one terrain (squareChunks: false exports one grid).`);
  // (the card keeps this line in its list: why the level is made in pieces)
  // (with helper processes, the desktop: several at a time where memory and cores allow, services/chunkWaves.js)
  const whyLine = options.chunkPool && n > 1
    ? `Large map (${N} px): built in ${n} chunks, several at a time where memory allows, then joined into one terrain`
    : `Large map (${N} px): built in ${n} chunks one after another to keep memory low, then joined into one terrain`;
  onProgress?.({ step: whyLine, pct: 0, phase: 'prepare', phaseFraction: 0, phaseWeights: CHUNKED_PHASE_WEIGHTS, completed: { step: whyLine, durationMs: null } });
  // the chunks kept on disk (services/chunkWork.js): the desktop runner's folder (options.chunkWork, a backend), or
  // the browser's private storage. Without one, every chunk is cut from the map as it is exported
  let work = null;
  try {
    const backend = options.chunkWork || (opfsAvailable() ? await opfsChunkBackend() : null);
    if (backend) work = createChunkWork(backend, { fingerprint: levelFingerprint(td, options, { levelName, N }), log: (m) => console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: ${m}`) });
    else console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: no disk store here; the chunks are cut from the map as they are exported and a run that stops starts over.`);
  } catch (e) { console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: no disk store (${e?.message || e}); the chunks are cut from the map as they are exported.`); work = null; }
  // The level's long tunnels, planned once from the whole map (services/levelTunnelPlan.js), as the pieces of a
  // level made from an overview get them: a tunnel a chunk's grid cuts takes that end's height from the level's line,
  // not from "somewhere under the ground there".
  let levelTunnels = null;
  if (n > 1) {
    try {
      const b = td.bounds;
      const plan = planLevelTunnels(td.osmFeatures || [], {
        center: { lat: (b.north + b.south) / 2, lng: (b.east + b.west) / 2 },
        groundAt: (lat, lng) => { const h = getTerrainHeightWorld(lat, lng, td); return Number.isFinite(h) ? h + td.minHeight : null; },
        inLevel: (lat, lng) => { const { u, v } = frameUV(b, lat, lng); return u > 0 && u < 1 && v > 0 && v < 1; },
        edgeProbeM: 3 * mpp, minLength: LEVEL_TUNNEL_MIN_M,
        // (what the export lays as a road or a track: services/beamngTunnelGrading.js solveExportTunnels)
        // (... and a footpath's tunnel the export may build as an underpass, beamngPedestrian.js)
        drawn: (f) => (f.type === 'railway' ? !!railKindOf(f.tags || {}) : shouldGenerateDecalRoads(f.tags?.highway, f.tags || {}) || isFootTunnelWay(f)),
      });
      if (plan.tunnels.length || plan.short.length) levelTunnels = plan;
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: long tunnels: ${plan.tunnels.length ? `${plan.tunnels.length} planned once for the whole level from the map (${plan.tunnels.slice(0, 8).map((t) => `${Math.round(t.length)} m, ${t.z0.toFixed(0)} to ${t.z1.toFixed(0)} m`).join('; ')}${plan.tunnels.length > 8 ? '; ...' : ''}): each chunk's end of a tunnel that its grid cuts takes its height from that line` : `none over ${LEVEL_TUNNEL_MIN_M} m lies whole inside the level: each chunk plans the tunnels it sees`}.`);
    } catch (e) { console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: long tunnels not planned for the whole level (${e?.message || e}); each chunk plans the tunnels it sees.`); }
  }
  // ... and whether each is built at all, where a chunk's grid cuts it (levelTunnelVerdicts below)
  if (levelTunnels && options.roadType !== 'none' && options.includeTunnels !== false) {
    try { await levelTunnelVerdicts(levelTunnels, td, { N, mpp, options, levelName, onProgress }); } catch (e) { console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: long tunnels: the verdicts for the whole level could not be made (${e?.message || e}); each chunk decides for the part it sees.`); }
  }
  // Measured bridge heights (US lidar), read once for the whole level as one grid reads them: the same requests the
  // data step made at Generate, so they come from the cache. Each chunk takes its part (surveyForChunk).
  let levelLidar = null;
  if (n > 1 && options.roadType !== 'none' && options.includeBridges !== false && options.lidarDecks !== false && (options.structureSolver ?? 'v2') === 'v2') {
    onProgress?.({ step: 'Reading measured bridge heights (US lidar survey)…', pct: 0, phase: 'prepare', phaseFraction: 0, phaseWeights: CHUNKED_PHASE_WEIGHTS });
    try {
      const inp = exportDataInputs(td, options);
      levelLidar = await prefetchLidarDecks(inp.terrainData, inp.squareSize, options, (k, m) => onProgress?.({ step: `Reading measured bridge heights (US lidar survey): node ${k + 1} of ${m}…`, pct: 0, phase: 'prepare', phaseFraction: 0, phaseWeights: CHUNKED_PHASE_WEIGHTS }));
    } catch (err) { levelLidar = { skipped: `the survey could not be read (${err?.message || err})` }; }
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: lidar decks for the whole level: ${levelLidar.skipped ? `skipped: ${levelLidar.skipped}` : `${levelLidar.dataset}, ${levelLidar.nodes} nodes, ${(levelLidar.bytes / 1e6).toFixed(1)} MB, ${levelLidar.points} points; each chunk reads its part`}.`);
  }
  // The regional look (biome) is the level's: chosen once from the whole map, as one grid chooses it (services/
  // beamngStagePrepare.js). Each chunk chose its own from its own mean height, land cover and area before this.
  let levelBiomeId = options.biomeId || null;
  if (!levelBiomeId && n > 1) {
    try {
      const regional = resolveRegionalBiome({ lat: center.lat, lon: center.lng, meanHeightM: sampleMeanHeight(td), features: td.osmFeatures || [], mapAreaM2: (N * mpp) ** 2, landCover: td.landCover || null });
      levelBiomeId = regional.biomeId;
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: regional look for the whole level: ${getBeamNGBiomeById(levelBiomeId)?.label || levelBiomeId} (${regional.reason}); every chunk takes it.`);
    } catch (e) { console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: the regional look could not be chosen for the whole level (${e?.message || e}); each chunk chooses its own.`); }
  }
  // The surrounding backdrop is the level's, round its outer edge: no chunk builds one (each chunk's own stood round
  // that chunk, through its neighbours). The merge builds it once from the level terrain's finished border
  // (services/levelBackdrop.js), with the water out over it.
  const levelBounds = td.bounds; const levelMin = Number(td.minHeight); const hasBackgroundMask = !!(td.backgroundMask || options.backgroundMask);
  const levelExtras = options.includeBackdrop ? async (ctx) => {
    const src = options.backdropElevationSource || 'global30m';
    const say = (text, f) => onProgress?.({ step: text, pct: 93, phase: 'zip', phaseFraction: 0.1 + 0.5 * (f || 0), phaseWeights: CHUNKED_PHASE_WEIGHTS });
    say(`Building the surrounding backdrop (${src === 'global30m' ? 'global 30 m' : src.toUpperCase()} elevation + satellite imagery, 8 tiles)…`, 0);
    return buildLevelBackdrop({
      ...ctx, bounds: levelBounds, mapMinHeight: levelMin, options, biome: getBeamNGBiomeById(levelBiomeId) || null, hasBackgroundMask,
      onProgress: (text, f) => say(`Backdrop: ${String(text).replace(/\.\.\.$/, '…')}`, f),
      log: (m) => console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: ${m}`),
    });
  } : null;
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: backdrop: ${options.includeBackdrop ? 'one for the whole level, built by the merge from the finished terrain\'s border; no chunk builds its own' : 'not asked for'}.`);
  // (the DecalRoad node spacing for the whole level's roads, as one grid chooses it: services/beamngDecalRoads.js)
  const nodeBudget = chooseRoadNodeSpacing(td.osmFeatures || [], { apply: false });
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: road nodes every ${nodeBudget.spacing.toFixed(2)} m in every chunk: ${nodeBudget.lengthKm.toFixed(0)} km of roads in the whole level, ~${nodeBudget.estimatedNodes} DecalRoad nodes at 2 m${nodeBudget.spacing > 2 ? ', past what BeamNG draws at load' : ', within what BeamNG draws at load'}.`);
  const memory = options.zipSink ? null : memorySink();
  const writer = createZipStreamWriter(options.zipSink || memory, { date: zipEntryDate() });
  let chunksFinished = 0;
  const { chunks, report, reportJson, structureChecks, ingameProbes } = await exportSquareInChunks({
    JSZip, td, center, levelName, work, releaseMap: options.releaseMap === true,
    // (the desktop: several chunks at a time in helper processes, desktop/runner/chunkPool.mjs)
    pool: options.chunkPool || null,
    sink: { put: (p, d) => writer.add(p, d), has: (p) => writer.has(p) },
    signal: options.signal || null,
    exportChunk: (ctd, cc, opts) => exportBeamNGLevel(ctd, cc, opts),
    levelInfo: levelInfoFor(options.viewDistance, N * mpp),
    levelExtras,
    // (each chunk's own steps stay in the log; the card shows the chunk being made. No step cache: a chunk is not the
    // map the cache knows)
    options: { ...options, includeBackdrop: false, ...(levelBiomeId ? { biomeId: levelBiomeId } : {}), levelName, levelTunnels, levelRoadNodeSpacingM: nodeBudget.spacing, ...(levelLidar ? { levelLidarFor: Object.assign((off) => surveyForChunk(levelLidar, off), { survey: levelLidar }) } : {}), zipSink: undefined, stepCache: null, onProgress: undefined, chunkWork: undefined, chunkPool: undefined, releaseMap: undefined },
    // (the lines the window shows: translated there by services/statusLines.js, statusLines.chunkCutting /
    // chunkExporting / chunkDone / chunksPlanWater / chunksMerging)
    onProgress: (p) => {
      const prog = (step, f, extra = {}, phase = 'chunks') => onProgress?.({ step, pct: Math.round(f * 90), phase, phaseFraction: f, phaseWeights: CHUNKED_PHASE_WEIGHTS, ...extra });
      // (the bar follows how many chunks are finished: they are made in waves, not in the order of their numbers)
      if (p?.step === 'plan') prog('Planning the level’s water once for the whole map…', 0.5, {}, 'prepare');
      // (the inputs cut and kept on disk before the first chunk: a short stretch at the front of the bar)
      else if (p?.step === 'save') prog(`Saving the map’s data to disk for chunk ${p.chunk} of ${p.of}…`, 0.6 + 0.4 * ((p.chunk - 1) / p.of), {}, 'prepare');
      // (several at a time in helper processes: the chunks being made now)
      else if (p?.step === 'pool') { if (p.chunks.length) prog(p.chunks.length > 1 ? `Chunks ${p.chunks.join(', ')} of ${p.of}: exporting ${p.chunks.length} at a time…` : `Chunk ${p.chunks[0]} of ${p.of}: exporting…`, chunksFinished / p.of); }
      else if (p?.chunk && p.step === 'reused') prog(`Chunk ${p.chunk} of ${p.of}: taken from the last try…`, chunksFinished / p.of);
      else if (p?.chunk && p.step === 'done') { chunksFinished++; prog(`Chunk ${p.chunk} of ${p.of}: exporting…`, chunksFinished / p.of, { completed: { step: p.reused ? `Chunk ${p.chunk} of ${p.of}: taken from the last try` : `Chunk ${p.chunk} of ${p.of} done`, durationMs: p.ms } }); }
      else if (p?.chunk) {
        prog(`Chunk ${p.chunk} of ${p.of}: ${p.step === 'generate' ? 'cutting from the map' : 'exporting'}…`, (chunksFinished + (p.step === 'generate' ? 0 : 0.1)) / p.of);
      } else onProgress?.({ step: 'Merging the chunks into one level…', pct: 92, phase: 'zip', phaseFraction: 0, phaseWeights: CHUNKED_PHASE_WEIGHTS });
    },
    log: (m) => console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: ${m}`),
  });
  onProgress?.({ step: 'Writing the level ZIP’s table of contents…', pct: 98, phase: 'zip', phaseFraction: 0.9, phaseWeights: CHUNKED_PHASE_WEIGHTS });
  const written = await writer.finish();
  // (the level is whole: what was kept for a resume goes)
  if (work) await work.clear().then(() => console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: the chunk store cleared (the level is finished).`), (e) => console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: the chunk store could not be cleared (${e?.message || e}).`));
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square chunks: level ZIP: ${written.files} file(s), ${(written.bytes / 2 ** 20).toFixed(1)} MB${written.zip64 ? ', ZIP64 (over 65,535 files or 4 GB)' : ''}.`);
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Square map written in ${((performance.now() - t0) / 1000).toFixed(1)} s: ${chunks.map((c) => `${c.key} ${(c.ms / 1000).toFixed(1)} s`).join(', ')}.`);
  onProgress?.({ step: 'Done', pct: 100, elapsedMs: performance.now() - t0 });
  return { blob: memory ? memory.blob() : null, filename: `${levelName}.zip`, structureChecks: structureChecks || null, ingameProbes: ingameProbes || null, report: report || '', reportJson: reportJson || null, steps: chunks.map((c) => ({ step: `chunk ${c.key}`, ms: c.ms })), reused: [] };
}

async function runBeamNGLevelExport(terrainData, center, options, jobLog) {
  // (what the stages share: each takes what it needs from it and leaves what later stages need)
  // The optional building texture pack, from what the data step downloaded (services/buildingTexturePackStore.js:
  // nothing is downloaded here). Asked for but not there: the game's own materials, and said.
  if (!options.buildingTexturePack && textureQuality(options.buildingTextures)) {
    const pack = await openTexturePack(options.buildingTextures);
    if (pack) options = { ...options, buildingTexturePack: pack };
    else console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Building textures (${options.buildingTextures}) were asked for but are not downloaded: this level uses the game's own building materials.`);
  }
  const ex = { terrainData, center, options, jobLog };
  exportSetup(ex);
  await exportContentChoice(ex);
  await exportTerrainFrame(ex);
  await exportRoads(ex);
  // (a chunked level's verdict window: the roads were laid as far as the tunnels' verdicts, levelTunnelVerdicts)
  if (options.tunnelVerdictsOnly === true) return { tunnelVerdicts: ex.decalRoads?.tunnelsOnly || null };
  await exportStructures(ex);
  await exportStreetProps(ex);
  await exportBaseTexture(ex);
  await exportTerrainMaterials(ex);
  await exportTerrainFile(ex);
  await exportHeightmapPicture(ex);
  await exportThumbnail(ex);
  await exportWater(ex);
  await exportFurniture(ex);
  await exportVegetation(ex);
  await exportBundledAssets(ex);
  await exportLevelData(ex);
  await exportLevelScript(ex);
  exportPicturesAndReports(ex);
  await exportLevelAssets(ex);
  await exportSceneTree(ex);
  return await exportCompress(ex);
}
