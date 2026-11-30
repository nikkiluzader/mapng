import { frameUV } from './mapFrame.js';
import JSZip from 'jszip';
import { hasShape, footprintTest } from './batchShape.js';
import { padTerrainToSquare } from './padToSquare.js';
import { createZipStreamWriter, memorySink } from './zipStreamWriter.js';
import { getTerrainHeightWorld } from './terrainLookup.js';
import { viewDistanceMeters } from './viewDistance.js';
import { planLevelTunnels } from './levelTunnelPlan.js';
import { BEAMNG_EXPORT_SERVICE_LOG, filterOSMFeaturesToBounds, sanitizeLevelId } from './beamngExportBase.js';
import { buildForestPlacements } from './beamngVegetation.js';
import { captureConsole } from './beamngExportReport.js';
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
export {
  splitAtDams, decalOntoDams, chooseRoadNodeSpacing, usedPavingMaterials, bridgeOverShortGaps, generateDecalRoads,
  generateDecalRoadsYielding, prepareRaceways, markDragStrips,
} from './beamngDecalRoads.js';
export { mapngLevelStamp } from './beamngLevelStamp.js';
export { zipEntryDate } from './beamngLevelZip.js';
export { defaultLidarProvider, exportDataInputs, prefetchLidarDecks } from './beamngLidarDecks.js';
export {
  SOURCE_DATA_DIR, MAP_DATA_LICENSE, sourceMapData, reportToMarkdown, buildReportJson,
} from './beamngExportReport.js';
export { buildBackdropMaterialDefs, buildBackdropSeamStrips, BACKDROP_FETCH } from './beamngBackdrop.js';
export {
  BRIDGE_MATERIAL, BRIDGE_STONE_MATERIAL, BRIDGE_DIRT_MATERIAL, TUNNEL_MATERIAL,
} from './beamngStructureModels.js';
export {
  GROUND_MODEL_DIR, GROUND_TEXTURE_REL, GROUND_ANCHOR_SIZE, groundAnchorPosition, GROUND_ANCHOR_SQUARE_M,
  GROUND_ANCHOR_DEPTH_M, groundModelMaterialDefs,
} from './beamngGroundModels.js';
export { settleSigns } from './beamngModelFiles.js';
export { FOREST_DENSITY, forestDensityMultiplier } from './beamngVegetation.js';
export { resolveNativeBarrierAsset } from './beamngBarriers.js';
export { ROAD_ARROW_MATERIAL, ROAD_ARROW_DECAL_DATA, generateTurnArrowDecals } from './beamngTurnArrows.js';
export { generateJunctionMarkingDecals } from './beamngJunctionPaint.js';
export { cutCoverDig, tunnelGroundMisfit } from './beamngTunnelGrading.js';
export { gradeDragStrips, gradeAbutments } from './beamngBridgeGrading.js';
export { buildWaterLookup } from './beamngWaterLookup.js';
export { pedestrianSurfaceLayers } from './beamngPedestrian.js';
export { cutNodesTo } from './beamngLevelFiles.js';
export {
  sidewalkPieces, markingLaneCounts, laneChangeCrossing, buildLineMarkingLayers, edgeBlendOverlap,
  cutSurfaceAtOtherSurfaces,
} from './beamngRoadLayers.js';
export {
  buildParkingMarkings, SITES_MAX_PARKING_SPOTS, siteRotation, sampleSiteSpots, buildParkingSpots,
} from './beamngParking.js';
export { lampSpotLight, sportsLightObjects } from './beamngStreetFurniture.js';
export { easeTightNodes, sanitizeRoadNodes } from './beamngRoadNodes.js';
export { laneLineShares, sharesFromAcross, findWidthTapers } from './beamngWidthTapers.js';
export { UNPAVED_ROAD_MATERIALS, unpavedLook, PAVING_MATERIALS, pavingOf, pavingStrips } from './beamngRoadStyles.js';
export { splitOnDecks } from './beamngWaterObjects.js';
export { PREVIEW_W, PREVIEW_H, generatePreviewBlob } from './beamngLevelImages.js';
export {
  SAFE_CAPS, roadEdgeMarginFor, setRoadEdgeMargin, setSafeCaps, setPaintSwitches,
} from './beamngExportState.js';
export { computeBeamNGTerrainSize, getTerrainHeightAtWorldXY } from './beamngExportBase.js';

/**
 * The six stages the export card shows (components/ui/StageLoader.vue), each
 * the export phases (beginStep) it covers, in the order they run.
 */
// a level built in pieces: the pieces (each generated and exported) and then the merge and its zip
const CHUNKED_PHASE_WEIGHTS = { prepare: 90, zip: 10 };
export const EXPORT_STEP_GROUPS = [
  { key: 'prepare', members: ['prepare', 'detail', 'lidar'] },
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
  const writer = createZipStreamWriter(options.zipSink || memory);
  const { chunks, report } = await exportChunkedLevel({
    sink: { put: (p, d) => writer.add(p, d), has: (p) => writer.has(p) },
    signal: options.signal || null,
    JSZip, chunked: ch, fetch,
    exportLevel: (td, cc, opts) => exportBeamNGLevel(td, cc, opts),
    // (the view distance from the whole level's width, not a chunk's)
    levelInfo: { visibleDistance: viewDistanceMeters(options.viewDistance, Math.max(ch.W, ch.H) * ch.mpp) },
    // (each chunk's own steps stay in the log; the progress shows the chunk being made)
    options: { ...options, levelName, levelTunnels, zipSink: undefined, stepCache: null, onProgress: undefined },
    // (the lines the window shows: translated there by services/statusLines.js, statusLines.chunkGenerating / chunkExporting / chunksMerging)
    // (the progress card draws its bar from the phase, the taskbar from pct: both are sent. Without a phase the card
    // stood at 0 % for 70 minutes of a 442-piece level while the taskbar filled. The pieces are the 'prepare' stage,
    // the merge and the zip the 'package' one; the status line says which piece)
    onProgress: (p) => {
      if (p?.chunk) {
        const f = (p.chunk - 1 + (p.step === 'generate' ? 0 : 0.5)) / p.of;
        onProgress?.({ step: `Chunk ${p.chunk} of ${p.of}: ${p.step === 'generate' ? 'generating from the cache' : 'exporting'}…`, pct: Math.round(f * 90), phase: 'prepare', phaseFraction: f, phaseWeights: CHUNKED_PHASE_WEIGHTS });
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

async function runBeamNGLevelExport(terrainData, center, options, jobLog) {
  // (what the stages share: each takes what it needs from it and leaves what later stages need)
  const ex = { terrainData, center, options, jobLog };
  exportSetup(ex);
  await exportContentChoice(ex);
  await exportTerrainFrame(ex);
  await exportRoads(ex);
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

// (tests: the planting on its own)
export { buildForestPlacements as __buildForestPlacements };
export { filterOSMFeaturesToBounds as __filterOSMFeaturesToBounds };
