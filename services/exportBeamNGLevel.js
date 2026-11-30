import { frameUV, isTurned, levelXY, levelLatLng } from './mapFrame.js';
import { backgroundLookup, filterFeaturesByBackground, rawWeightLookup } from './backgroundMask.js';
import { replayingSources } from './sourceWording.js';
import JSZip from 'jszip';
import { createZipCompressor, precompressZipEntries } from './zipCompress.js';
import { exportTer } from './exportTer.js';
import { shapeRows, shapeOf, hasShape, inFootprint, keepSquareFor, footprintTest } from './batchShape.js';
import { footprintClipper } from './footprintClip.js';
import { padTerrainToSquare } from './padToSquare.js';
import { createZipStreamWriter, memorySink } from './zipStreamWriter.js';
import { buildTerrainMaterials } from './osmTerrainMaterials.js';
import { planPools, poolFootprints, squareOpens } from './pools.js';
import { damAt, damGuardrails, damTopGeometry, assignDamAxes, settleDamEnds } from './dams.js';
import { planFountains, fountainFootprints } from './fountains.js';
import { planPitches, pitchFootprints } from './sportsFields.js';
import { levelCrossingBarriers, buildLevelCrossingMeshes } from './levelCrossingBarriers.js';
import { planStepFlights, buildStepFlightMeshes, stepWidth } from './stepFlights.js';
import { findBridgeTowers, towerHouseTags } from './bridgeTowers.js';
import {
  getBuildingMaterialDefs, garageExtras, isGarageFeature, FACADE_EMISSIVE_FILE, letterName,
} from './beamngBuildings.js';
import { planCarports } from './beamngCarports.js';
import { placeTrafficCalming } from './trafficCalming.js';
import { placeBollards } from './bollards.js';
import { CHANNEL_BED_MAX_M, CHANNEL_ROAD_CLEAR_M, carveLakeBeds, carveRiverChannels, carveWaterUnderDecks, fillRemnants, levelUnderDecks, lowerSeabed, planLakes, planRivers } from './beamngWater.js';
import { tunnelDryZones, tunnelsBelow, hasInlandBelowSea } from './beamngWaterClip.js';
import { placeCurveWarnings } from './curveWarningSigns.js';
import { treeItemHeight } from './beamngTrees.js';
import { openWaterAtEdge, landCoverAt, WC } from './worldCover.js';
import { planQuayWalls, buildQuayWallMesh } from './quayWalls.js';
import { TREE_MIX_CREDIT } from './treeSpecies.js';
import { placeBoats } from './boats.js';
import { satelliteGroundClasses } from './osmTexture.js';
import { SHAPE_IMPOSTER_FILES } from './beamngTreeLibrary.js';
import { TEXTURE_LINK_TARGETS } from './textureLinkTargets.js';
import { prepareCroppedTerrainData } from './cropTerrain.js';
import { stepHash, cachedStep, terrainFingerprint } from './stepCache.js';
import { planSpawnPoints, spawnReportLines } from './spawnPoints.js';
import { renderSpawnPreviews } from './spawnPreview.js';
import { backdropHeightSampler, planBackdropWater, insidePart } from './backdropWater.js';

// (the build, in the step cache keys of steps whose code spans many modules:
// a new build makes them again; no build constant (Node tests): those steps
// aren't cached unless options.stepCodeVersion names the code)
const STEP_CODE_BUILD = typeof __BUILD_HASH__ !== 'undefined' && typeof __BUILD_TIME__ !== 'undefined' ? `${__BUILD_HASH__}@${__BUILD_TIME__}` : null;
const jsonOf = (v) => JSON.stringify(v, (k, x) => (x instanceof Map ? [...x.values()] : x instanceof Set ? [...x] : x));
import { gradeGarageFootprints } from './buildingFoundations.js';
import { geoToWorldPoint, getTerrainHeightWorld, terrainDrape, terrainGroundAt } from './terrainLookup.js';
import { buildMeshRoads, MESH_ROAD_MATERIAL, MESH_ROAD_MATERIAL_DEF, structureTest } from './meshRoads.js';
import { viewDistanceMeters, fogDensityFor } from './viewDistance.js';
import { HERO_ROADS_FILE, HERO_ROADS_LUA } from './heroRoadsLua.js';
import { civilTimeAt } from './timeZone.js';
import { measureStructures, roadLinesFromDecals } from './structures/metrics.js';
import { part } from './tagModels.js';
import { fillRows, rowDirection } from './areaRows.js';
import { buildPlatformMeshes } from './platforms.js';
import { leaveBridgeBuildings } from './bridgeBuildings.js';
import { buildingsUnderDecks } from './buildingsUnderDecks.js';
import { wingWallRuns, buildWingWallMesh } from './structures/wingWalls.js';
import { buildMonumentMeshes, monumentKind, monumentHeight } from './monuments.js';
import { buildMiniRoundaboutMeshes, miniRoundaboutDiameter } from './miniRoundabouts.js';
import { appendAll, keepInPlace } from './keepInPlace.js';
import { planLevelTunnels } from './levelTunnelPlan.js';
import { composeTerrain } from './structures/terrainCompose.js';
import { addFineGroundDetail } from './terrainDetail.js';
import { findPortalBuildings, portalBuildingTags } from './portalBuildings.js';
import { styleDecks, linkCrossings, linkArchCrossings, thinArchDecks } from './bridgeStyles.js';
import { buildLampGlowDAE, lampGlowMaterialDef, LAMP_GLOW_SHAPE, buildFloodGlowDAE, floodGlowMaterialDef, FLOOD_GLOW_SHAPE } from './lampGlow.js';
import { resolveBuildingRoadConflicts } from './buildingRoadConflicts.js';
import { shapingSwitches } from './structures/shaping.js';
import { decksFromSolver, applySolvedHeights, roadLinesFromSolver, solvedHeightAt } from './structures/adapters.js';
import { checkRoadSurface } from './structures/metrics.js';
import { createBeamNGLinkFileRegistry } from './beamngLinkFiles.js';
import { getBiomeRuntimeMaterialDefs } from './beamngRuntimeMaterialCatalog.js';
import { getFuelStationRuntimeMaterialDefs } from './beamngFuelStationMaterials.js';
import { validateBeamNGZipStructure } from './beamngExportConformance.js';
import { resolveRoadRulesAt } from './countryRules.js';
import { applyRegionalWidths } from './regionalWidths.js';
import { buildRoadSignProps } from './roadSigns.js';
import { buildIngameProbes } from './ingameProbes.js';
import { gradeTurningCircle } from './turningCircles.js';
import { buildPlazaMeshes, courtyardPathHalf, courtyardPaved, getPlazaMaterialDefs, isCourtyard, isPlaza, unpavedSurface, plazaSurface, PLAZA_MATERIAL, plazaTileM } from './plazas.js';
import {
  buildSidewalkMeshesParallel, cornerPatches, inferCrossingSidewalks, buildWallDeckMesh, gutterLines,
  lowerUnderWallDecks, checkPavedGround, CURB_ONLY_M, getSidewalkMaterialDefs, sidewalkFootways, streetSides,
  DEFAULT_SIDEWALK_LOOK, setCurbHeight,
} from './beamngSidewalks.js';
import { buildRoadNameZones } from './roadNameZones.js';
import { placeStreetProps, hash01 as propHash, roadsidePolesRegion } from './streetProps.js';
import {
  widenDecksForSidewalks, deckHeightAt, hitsDeck, alongDeck, deckEdges, PARAPET_W_M,
} from './beamngBridges.js';
import { lowBoxSquareAt, lowMouthHoleAt, tunnelReach, hitsTunnel, galleryRoofHalf } from './beamngTunnels.js';
import {
  PROP_HYDRANT, PROP_BINS, PROP_SHAPES, US_SIGN_SHAPES, getPowerWireMaterialDefs, CARPORT_SHAPE,
} from './beamngPropLibrary.js';
import { buildCarriagewayIndex, carriagewaysAt, isOnOtherCarriageway } from './roadMarkingCuts.js';
import { buildBeamNGSignalExportBundle } from './beamngSignals.js';
import { backdropImageryFetch } from './backdropImagery.js';
import { RAIL_DEPTH_M, railHalfWidth } from './railways.js';
import { pathCrossingPads, railMaterialDefs } from './railTrack.js';
import {
  buildUrbanRoadClassifier, getDefaultLaneWidthMeters, markShortSpans, withoutAssumedParking,
} from './roadWidth.js';
import {
  getBeamNGBiomeById, getGlobalEnvironmentMap, getGroundCoverProfile, getShapeMaterialDefsForBiome, getTrafficProfile,
} from './beamngBiomeCatalog.js';
import { resolveRegionalBiome } from './beamngRegion.js';
import { contentExportOptions, contentOn, filterOsmByTags, filterWaterKinds, filterFootBridges } from './buildContent.js';
import { composeTerrainParallel } from './composeWorker.js';
import { gradePaved, VERGE_RAISE_MAX_M } from './pavedArea.js';
import { VERGE_M, VERGE_BLEND_M } from './pavedSidewalks.js';
import { relaxSeams } from './terrainSeams.js';
import { fastHypot } from './fastMath.js';
import {
  roundTo, BEAMNG_EXPORT_SERVICE_LOG, getTerrainHeightAtWorldXY, generatePersistentId, inRingXY, formatNumber,
  formatBytes, computeBeamNGTerrainSize, filterOSMFeaturesToBounds, computeSquareSize, rotationMatrixFromYaw,
  sanitizeLevelId, pointInRings, getRegionForCountry, getTurnOnRedForCountry,
} from './beamngExportBase.js';
import { exportState, SAFE_CAPS, setSafeCaps, setPaintSwitches, setRoadEdgeMargin } from './beamngExportState.js';
import { findSpawnPosition, findRoadSpawn } from './beamngSpawn.js';
import {
  getTerrainTextureBlob, fitBaseTexture, paintTextureOutsideShape, SHAPE_MASK_MAX_PX, buildVegetationMask,
  generateHeightmapPng, generatePreviewBlob, PREVIEW_W, PREVIEW_H,
} from './beamngLevelImages.js';
import {
  splitOnDecks, coastLinesOf, pierAreasOf, buildSeaBlockObjects, buildSeaLevelWaterPlane, buildWaterBlockObjects,
  buildRiverObjects, buildPoolWaterObjects, STILL_WATER_LOOKS,
} from './beamngWaterObjects.js';
import {
  pavingOf, unpavedLook, pavingStrips, PAVING_MATERIALS, UNPAVED_ROAD_MATERIALS, isRaisedBuildingPart, GUTTER_WIDTH_M,
  GUTTER_MATERIAL,
} from './beamngRoadStyles.js';
import { laneLineShares, sharesFromAcross, findWidthTapers } from './beamngWidthTapers.js';
import { makeRoadDecal, easeTightNodes } from './beamngRoadNodes.js';
import {
  RAIL_BED_PAD_M, railBedRings, collectMappedStreetProps, GARAGE_LIGHT_TEMPLATE, isUndergroundWater,
  buildTrafficSignalObjects, buildStreetFurnitureObjects, deckRoadsForLamps, sportsLightObjects, buildFuelStations,
  getSignRuntimeMaterialDefs,
} from './beamngStreetFurniture.js';
import { buildParkingSpots, buildParkingMarkings, sampleSiteSpots, siteRotation } from './beamngParking.js';
import {
  isBridgeRoad, getMarkingStyle, sidewalkPieces, markingLaneCounts, cutSurfaceAtOtherSurfaces, SURFACE_RANK,
  CORNER_JUNCTION_REACH_M, surfaceKeyOf, surfaceLook,
} from './beamngRoadLayers.js';
import { toNDJSON, SEAM_ON_GROUND_M, SEAM_OFF_GROUND_M, writeSimGroupTree } from './beamngLevelFiles.js';
import { buildWaterLookup, LAKE_KEEP_M, ROAD_LAYER_MARGIN_M, WATERWAY_HALF_M } from './beamngWaterLookup.js';
import { heightMapEditor } from './beamngHeightEdits.js';
import {
  gradePitchGround, gradeDragStrips, QUAY_TOWN_REACH_M, QUAY_PATH_CLASSES, QUAY_GREEN,
} from './beamngBridgeGrading.js';
import { generateJunctionMarkingDecals, buildDeckPaths } from './beamngJunctionPaint.js';
import { generateTurnArrowDecals, ROAD_ARROW_DECAL_DATA, ROAD_ARROW_MATERIAL } from './beamngTurnArrows.js';
import {
  isOpenGround, HOUSE_BUILDINGS, HOUSE_RING_MAX_M2, gateWaysOf, buildCloudObjects, buildNativeBarrierObjects,
  buildBarrierFolderItems,
} from './beamngBarriers.js';
import {
  forestDensityMultiplier, UNDERWATER_ROAD_M, buildClearanceIndex, SEAM_ROAD_MARGIN_M, buildForestPlacements,
  VEGETATION_CLEAR_LOW_M, VEGETATION_CLEAR_TREE_M, serializeForestFiles, buildGroundCoverObjects,
  cloneManagedItemData, buildForestBrushItems,
} from './beamngVegetation.js';
import { generatePowerWireDAEs, generateSidewalkTileDAEs, settleSigns } from './beamngModelFiles.js';
import {
  GROUND_ANCHOR_SIZE, GROUND_ANCHOR_SQUARE_M, GROUND_ANCHOR_DEPTH_M, generateGroundModelDAEs, GROUND_TEXTURE_REL,
  MAPNG_GROUND_MODELS, groundAnchorPosition, GROUND_MODEL_DIR, groundModelMaterialDefs,
} from './beamngGroundModels.js';
import {
  buildLevelRailways, generateBridgeDAEs, generateTunnelDAEs, buildTunnelGroups, getBridgeMaterialDefs,
  getTunnelMaterialDefs,
} from './beamngStructureModels.js';
import { generateOSMObjectsDAE, buildingTileSize } from './beamngBuildingModels.js';
import {
  STEP_CACHE_VERSION, BACKDROP_CODE, generateTerrainBackdropDAE, buildBackdropMaterialDefs,
} from './beamngBackdrop.js';
import {
  captureConsole, exportPhaseWeights, byteSizeOf, buildBeamNGExportReport, sourceMapData, reportToMarkdown,
  buildReportJson, SOURCE_DATA_DIR, MAP_DATA_LICENSE, ZIP_FILE_COST_S, ZIP_MB_COST_S,
} from './beamngExportReport.js';
import { sampleMeanHeight, prefetchLidarDecks, findHighestTerrainPoint } from './beamngLidarDecks.js';
import { zipEntryDate, streamZipToWritable, generateZipToOPFS } from './beamngLevelZip.js';
import { mapngLevelStamp } from './beamngLevelStamp.js';
import { loadMapngFlagAsset, loadMapngCubemapAsset, buildCubemapMaterialDefs } from './beamngLevelAssets.js';
import {
  generateDecalRoadsYielding, PATH_HIGHWAYS, tunnelFootprints, wingWallSameRoad, usedPavingMaterials,
} from './beamngDecalRoads.js';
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
  // (the map data as it came in, before What to build leaves anything out: bundled for bug reports, addSourceData)
  const sourceOsmFeatures = terrainData?.osmFeatures;
  const {
    baseTexture = 'hybrid',
    includeBuildings = true,
    includeSidewalks: sidewalksWanted = true,
    // 'mesh': raised slabs with curbs (the default). 'decal': flat strips on the ground, and every
    // footpath a decal (buildPedestrianStreetDecals): far lighter to build and to render.
    sidewalkStyle = 'mesh',
    // 'decal': MapNG's own road surfaces (the default). 'hero' (experimental): the level also carries a script
    // that builds BeamNG Hero Roads over them when it loads (heroRoadsLua.js)
    roadSurface = 'decal',
    // the raised sidewalks' height over the road: 'standard' (15 cm), 'low' (8 cm), 'flush' (3 cm)
    curbHeight: curbHeightChoice = 'standard',
    // (experimental) the ground as tiled models instead of a TerrainBlock (generateGroundModelDAEs); keepSquare(i, j)
    // false leaves a terrain square out (a shaped level: tiles, a road's corridor)
    groundAsModels = false,
    groundKeepSquare = null,
    // a shaped level (services/batchShape.js): { size, rects: [[x, y, w, h]...] } in the export grid's pixels (rows
    // from the north). Plain data, so it crosses to the desktop runner. The ground, the map data, the trees and props
    // and the spawn keep to these rects' union (the footprint).
    groundShape = null,
    // a chunk of a chunked level (services/chunkLayout.js): [cx0, cy0, cx1, cy1], the core it owns in this grid's
    // pixels (rows from the north); only what lies in it is kept (ground, objects, roads cut at its edge)
    chunkCore = null,
    // a chunk's seam with its finished neighbours (services/chunkedExport.js): { target, weight } (Float32Array N x N,
    // rows from the north): the final ground blended toward target by weight (1 at the shared edge, 0 EASE pixels in);
    // everything on that ground moves with it
    seamBlend = null,
    // (tests and plots: called with the post-blend's moves, { levelName, N, delta, weight, core })
    seamDebug = null,
    // (a chunk: the whole level's name for the thumbnail and for info.json's title, not the chunk's own)
    previewTitle = null,
    // a chunk: the finished neighbours' solved road heights (services/chunkSeamRoads.js seamRoadLookup), held in the
    // seam's band; and whether to hand this chunk's own on (finalRoads)
    seamRoads = null,
    // a chunk: the level's own lines for its long tunnels (services/levelTunnelPlan.js): { zAt(lat, lng) }
    levelTunnels = null,
    // hand back the final heights (Float32Array, rows from the north) for the neighbours' seams
    keepFinalHeights = false,
    // (tests: the ground models' error bound in metres; groundMesh.js GROUND_MAX_ERROR_M when unset)
    groundMaxError = undefined,
    // the local tree mix (treeSpecies.js) when already known; undefined: fetched
    treeSpeciesMix: requestedTreeMix = undefined,
    // the slabs' concrete: a key of SIDEWALK_LOOKS (beamngSidewalks.js)
    sidewalkLook = DEFAULT_SIDEWALK_LOOK,
    includeBackdrop = false,
    includeBridges = true,
    includeTunnels = true,
    includeWater = true,
    seaLevelOffset = 0,
    includeNativeBarriers = true,
    // off: no content caps (buildings, barriers, lamps, trees ...): SAFE_CAPS
    safeCaps = true,
    includeTrees = true,
    // trees in woods, canopy and scrub: a key of FOREST_DENSITY
    forestDensity = 'normal',
    includeRocks = false,
    backdropElevationSource = 'global30m',
    backdropGpxzApiKey = '',
    // the backdrop's satellite imagery (services/backdropImagery.js) and the stitched
    // picture's limit where the export runs (a browser tab's; none given: the canvas's)
    backdropImagery = 'standard',
    backdropStitchLimit = 0,
    // DecalRoads are the recommended road system: the community MapNG guide
    // calls Road Architect unstable for serious editing, and the single-tile UI
    // already defaults to 'decal'. Keep all entry points aligned on that.
    roadType = 'decal',
    biomeId,
    levelName: requestedLevelName = '',
    country,
    rightHandDrive,
    onProgress,
  } = options;
  exportState.groundAsModels = !!groundAsModels;
  exportState.chunkZAdjust = null;
  {
    // (the chunk's test in its own world metres: pixel x = x / sq + N / 2, row y = N / 2 - y / sq)
    const N = Number(terrainData?.width) || 0;
    const sqC = Number(terrainData?.processingMetersPerPixel) > 0 ? Number(terrainData.processingMetersPerPixel) : 1;
    exportState.chunkOwns = Array.isArray(chunkCore) && chunkCore.length === 4 && N > 0
      ? (x, y) => { const px = x / sqC + N / 2; const py = N / 2 - y / sqC; return px >= chunkCore[0] && px < chunkCore[2] && py >= chunkCore[1] && py < chunkCore[3]; }
      : null;
    if (exportState.chunkOwns) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: keeping only its core, pixels ${chunkCore.join(', ')} of ${N}² (ground, objects by position, roads cut at its edge).`);
  }
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Ground: ${groundAsModels ? `as models (experimental): the ground in tiled models with collision (the only TerrainBlock a small flat anchor under the spawn)${groundKeepSquare ? ', only the shape\'s squares' : ''}; DecalRoads projected onto objects; no ground cover (it grows on TerrainBlock layers only)` : 'a TerrainBlock (the default)'}.`);
  // (raised sidewalks are built only in the mesh style; the decal style draws strips instead)
  const includeSidewalks = sidewalksWanted && sidewalkStyle !== 'decal';
  const sidewalkStrips = sidewalksWanted && sidewalkStyle === 'decal';
  // (set for this export: the sidewalk builder and what stands on sidewalks read it)
  const curbHeightM = setCurbHeight(curbHeightChoice);
  // Terrain shaping at export (advanced mode): a master switch and one per
  // kind of road. Off, the export leaves those heights exactly as generated.
  const shapingOptions = {
    terrain: options.shapeTerrain !== false,
    roads: options.shapeRoads !== false,
    bridges: options.shapeBridges !== false,
    overpasses: options.shapeOverpasses !== false,
    tunnels: options.shapeTunnels !== false,
  };
  const shaping = shapingSwitches(shapingOptions);
  const shapeExtras = shapingOptions.terrain && options.shapeExtras !== false;
  // fine ground detail on levels from the global 30 m (terrainDetail.js); never on lidar or uploads
  const shapeDetail = shapingOptions.terrain && options.shapeDetail !== false;
  // Backward compat: generatePbrMaterials (bool) → pbrSource (string)
  let pbrSource = options.pbrSource;
  if (pbrSource === undefined) {
    pbrSource = options.generatePbrMaterials === false ? 'none' : 'osm';
  }

  setSafeCaps(safeCaps !== false);
  setPaintSwitches({ markings: contentOn(options, 'markings'), crosswalks: contentOn(options, 'crosswalks') });
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Start exportBeamNGLevel`);
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Input summary:`, {
    center,
    terrainWidth: terrainData?.width,
    terrainHeight: terrainData?.height,
    hasBounds: !!terrainData?.bounds,
    osmFeatureCount: Array.isArray(terrainData?.osmFeatures) ? terrainData.osmFeatures.length : null,
    options: {
      baseTexture,
      includeBuildings,
      includeBackdrop,
      includeWater,
      seaLevelOffset,
      includeNativeBarriers,
      safeCaps,
      includeTrees,
      includeRocks,
      backdropElevationSource,
      includeBridges,
      includeTunnels,
      shaping: { ...shaping, extras: shapeExtras, master: shapingOptions.terrain },
      roadType,
      biomeId,
      levelName: requestedLevelName,
      country,
      rightHandDrive,
      pbrSource,
    },
  });
  /**
   * Yield one event-loop tick so UI paint and GC can run during long exports.
   */
  const yield_ = () => new Promise(r => setTimeout(r, 0));
  const exportStartedAt = new Date();
  const exportT0 = performance.now();
  const processingLog = [];
  const featureTypeCount = (type) => (terrainData?.osmFeatures || []).reduce((n, f) => n + (f?.type === type ? 1 : 0), 0);
  const phaseWeights = exportPhaseWeights({
    size: computeBeamNGTerrainSize(terrainData.width, terrainData.height),
    osmFeatureCount: Array.isArray(terrainData?.osmFeatures) ? terrainData.osmFeatures.length : 0,
    roadCount: roadType === 'none' ? 0 : featureTypeCount('road'),
    buildingCount: includeBuildings ? featureTypeCount('building') : 0,
    includeBackdrop,
    fineDetail: shapeDetail && !!terrainData?.coarseElevation,
    bridgeLidar: roadType !== 'none' && includeBridges && options.lidarDecks !== false && (options.structureSolver ?? 'v2') === 'v2',
  });
  const totalWeight = Object.values(phaseWeights).reduce((sum, w) => sum + w, 0);
  let weightDone = 0;
  let lastPct = 0;
  let currentStep = null;   // { phase, step, pct }
  let currentStepStartedAt = exportT0;
  // Overall percent: the phases finished plus the share of the current one
  // done, never moving backwards and holding 100 for the end.
  const percentAt = (fraction) => {
    const w = currentStep ? (phaseWeights[currentStep.phase] ?? 0) : 0;
    const pct = Math.floor(((weightDone + w * Math.max(0, Math.min(1, fraction))) / totalWeight) * 100);
    lastPct = Math.max(lastPct, Math.min(99, pct));
    return lastPct;
  };
  /**
   * Emit progress to the export UI: the step's text, the overall percent and,
   * on a new step, the one just finished with its duration.
   */
  const report = (step, fraction = 0, completed = null) => {
    const pct = percentAt(fraction);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Step`, { step, pct });
    onProgress?.({
      step, pct, elapsedMs: performance.now() - exportT0, completed,
      // for the stage card (EXPORT_STEP_GROUPS): the phase running, its share done, every phase's weight
      phase: currentStep?.phase ?? null, phaseFraction: Math.max(0, Math.min(1, fraction)), phaseWeights,
    });
  };
  /**
   * Close the active step into the processing log.
   */
  const closeStep = () => {
    if (currentStep === null) return null;
    const entry = { step: currentStep.step, pct: currentStep.pct, durationMs: performance.now() - currentStepStartedAt };
    processingLog.push(entry);
    weightDone += phaseWeights[currentStep.phase] ?? 0;
    currentStep = null;
    return entry;
  };
  /**
   * Start a timed processing step (one of exportPhaseWeights' phases).
   */
  const beginStep = (phase, step) => {
    const completed = closeStep();
    currentStep = { phase, step, pct: 0 };
    currentStep.pct = percentAt(0);
    currentStepStartedAt = performance.now();
    report(step, 0, completed);
  };
  const finishProcessingLog = () => { closeStep(); };
  // (steps taken from the step cache, unchanged since the last export)
  const reusedSteps = [];

  beginStep('prepare', `Preparing ${terrainData.width}×${terrainData.height} terrain and ${Array.isArray(terrainData?.osmFeatures) ? terrainData.osmFeatures.length : 0} OSM features…`);
  await yield_();

  // (an outline tagged building=no is not a building: data parsed before the parser knew it (a cached Generate, a
  // test area) still had one, a water-sports base's 5,400 m2 grounds by Lac de Tignes standing over the beach)
  if ((terrainData?.osmFeatures || []).some((f) => f?.type === 'building' && f.tags?.building === 'no' && !f.tags?.historic)) {
    terrainData = { ...terrainData, osmFeatures: terrainData.osmFeatures.filter((f) => !(f?.type === 'building' && f.tags?.building === 'no' && !f.tags?.historic)) };
  }

  // What to build (services/buildContent.js): the OSM features of every
  // feature switched off, and the tags left out one by one, gone from the
  // export's data before anything is built
  const contentChoice = contentExportOptions(options.contentOff, options.excludeTags);
  const contentFilter = filterOsmByTags(terrainData?.osmFeatures, contentChoice.excludeTags);
  if (contentFilter.removed) {
    terrainData = { ...terrainData, osmFeatures: contentFilter.features };
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} What to build: ${contentChoice.contentOff.length} feature(s) off; ${contentFilter.removed} OSM features left out (${Object.entries(contentFilter.byTag).slice(0, 8).map(([k, n]) => `${k} ${n}`).join(', ')}).`);
  }
  // a shaped level: the map data kept to the footprint (services/footprintClip.js), nothing built where there is no
  // ground; and the ground models' square test from the same rects
  let footprint = null;
  if (hasShape(groundShape)) {
    if (groundShape.size !== terrainData.width || terrainData.width !== terrainData.height || !terrainData.bounds) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Shape: skipped, its grid (${groundShape.size}) is not the terrain's (${terrainData.width}×${terrainData.height}); the whole square is built.`);
    } else {
      const fc = footprintClipper(terrainData.bounds, groundShape);
      const before = (terrainData.osmFeatures || []).length;
      const { features, stats } = fc.clip(terrainData.osmFeatures);
      terrainData = { ...terrainData, osmFeatures: features };
      let px = 0; const rows = shapeRows(groundShape, groundShape.size); for (const r of rows) if (r) for (const [a, b] of r) px += b - a;
      footprint = { keepSquare: keepSquareFor(groundShape), rows, size: groundShape.size };
      // a chunk: buildings made by the chunk whose core holds their middle (each building's mesh exactly once)
      if (Array.isArray(chunkCore)) {
        const b = terrainData.bounds; const N = groundShape.size; let dropped = 0;
        const inCore = (lat, lng) => { const q = frameUV(b, lat, lng); const px = q.u * N; const py = q.v * N; return px >= chunkCore[0] && px < chunkCore[2] && py >= chunkCore[1] && py < chunkCore[3]; };
        const kept = terrainData.osmFeatures.filter((f) => {
          if (f?.type !== 'building' || !Array.isArray(f.geometry) || !f.geometry.length) return true;
          let la = 0; let ln = 0; for (const q of f.geometry) { la += q.lat; ln += q.lng; }
          const own = inCore(la / f.geometry.length, ln / f.geometry.length); if (!own) dropped++; return own;
        });
        terrainData = { ...terrainData, osmFeatures: kept };
        console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: ${dropped} building(s) whose middle is outside its core left to their own chunks.`);
      }
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Shape: ${shapeOf(groundShape).runs ? 'a corridor' : `${shapeOf(groundShape).rects.length} tile(s)`}, footprint ${formatNumber(px, 0)} px (${formatNumber((100 * px) / (groundShape.size * groundShape.size), 1)}% of the ${groundShape.size}² grid); map data kept to it: ${before} feature(s) in, ${stats.kept} kept whole, ${stats.cut} line(s) cut at its edge into ${stats.pieces} piece(s), ${stats.dropped} outside dropped.`);
    }
  }
  const built = (id) => contentOn(options, id);
  // (Fine-tuning, "Assume street parking": off unless asked for. Town streets with no parking
  // tags are then built without the default parking lane a side: roadWidth.js)
  if (options.assumeParking !== true) {
    const np = withoutAssumedParking(terrainData?.osmFeatures);
    if (np.changed) {
      terrainData = { ...terrainData, osmFeatures: np.features };
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Street parking not assumed: ${np.changed} street(s) built at their driving width.`);
    }
  }
  // (footbridges switched off: gone with their stretch of path)
  {
    const fb = filterFootBridges(terrainData?.osmFeatures, options);
    if (fb.removed) {
      terrainData = { ...terrainData, osmFeatures: fb.features };
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} What to build: ${fb.removed} footbridge(s) left out.`);
    }
  }
  // (the water kinds switched off: rivers, lakes, the sea's coastline)
  {
    const w = filterWaterKinds(terrainData?.osmFeatures, options);
    if (w.removed) {
      terrainData = { ...terrainData, osmFeatures: w.features };
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} What to build: water left out: ${['rivers', 'lakes', 'sea'].filter((id) => !built(id)).join(', ')} (${w.removed} OSM features).`);
    }
  }

  // BeamNG TerrainBlock expects square power-of-two terrain dimensions.
  // Center-crop everything (heightmap, bounds, textures) so terrain, texture,
  // and OSM objects share the same footprint.
  let td = terrainData;
  const targetBeamNGSize = computeBeamNGTerrainSize(td.width, td.height);
  const didCropToSquare = td.width !== targetBeamNGSize || td.height !== targetBeamNGSize;
  if (didCropToSquare) {
    const cropSize = targetBeamNGSize;
    report(`Cropping terrain to ${cropSize}×${cropSize} (BeamNG needs a square power of two)…`);
    td = await prepareCroppedTerrainData({ ...td, exportCropSize: cropSize });
  }

  // buildings standing on drawn roads: ML outlines left out, OSM ones cut
  // back from the lanes (buildingRoadConflicts.js), before anything is built
  // on or around them
  let buildingConflicts = null;
  let boundedFeatures = filterOSMFeaturesToBounds(td.osmFeatures, td.bounds);
  // Background areas (backgroundMask.js): the hills nobody drives keep their
  // shape, without buildings, trees, props or roads wholly inside them
  const bgMask = td.backgroundMask || options?.backgroundMask || null;
  const bgLook = bgMask ? backgroundLookup(bgMask, { n: 2048 }) : null;
  // No smoothing areas (the same mask's `raw` strokes): the roads there are
  // held on the ground as generated, never levelled into it
  const rawLook = bgMask ? rawWeightLookup(bgMask, { n: 2048 }) : null;
  const rawAtWorld = rawLook ? (() => {
    const b = td.bounds; const mb = bgMask.bounds; const ws = td.width * computeSquareSize(td);
    return (x, y) => {
      const { lat, lng } = levelLatLng(b, x, y, ws);
      const mq = frameUV(mb, lat, lng); return rawLook.full(mq.u, mq.v);
    };
  })() : null;
  const bgAtWorld = (() => {
    if (!bgLook) return () => false;
    const b = td.bounds; const mb = bgMask.bounds; const ws = td.width * computeSquareSize(td);
    return (x, y) => {
      const { lat, lng } = levelLatLng(b, x, y, ws);
      const mq = frameUV(mb, lat, lng); return bgLook(mq.u, mq.v);
    };
  })();
  // (a list of scene objects or spots, in place: those standing in background go)
  const keepOutOfBackground = (list) => {
    if (!bgLook || !Array.isArray(list)) return;
    // (in place, item by item: `list.push(...kept)` overflowed the stack past about 125,000 kept items)
    keepInPlace(list, (o) => { const p = o?.position || o?.pos; return !(Array.isArray(p) && bgAtWorld(Number(p[0]), Number(p[1]))); });
  };
  if (bgLook && boundedFeatures?.length) {
    const before = boundedFeatures.length;
    boundedFeatures = filterFeaturesByBackground(boundedFeatures, bgLook, bgMask.bounds);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Background areas: ${Math.round(bgLook.fraction * 100)}% of the map; ${before - boundedFeatures.length} map feature(s) left out there.`);
  }
  // sidewalks OSM leaves unmapped where it maps a crossing onto them
  if (sidewalksWanted && boundedFeatures?.length) {
    const b = td.bounds; const ws = td.width * computeSquareSize(td);
    const before = boundedFeatures;
    boundedFeatures = inferCrossingSidewalks(boundedFeatures, (p) => levelXY(b, p.lat, p.lng, ws));
    const n = boundedFeatures.filter((f, i) => f !== before[i]).length;
    if (n) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Sidewalks: ${n} untagged street way(s) given sidewalks where crossings end beside them.`);
  }
  // (a short bridge carries no parking lanes)
  if (boundedFeatures?.length) {
    const b = td.bounds; const ws = td.width * computeSquareSize(td);
    boundedFeatures = markShortSpans(boundedFeatures, (p) => levelXY(b, p.lat, p.lng, ws));
  }
  // (a bridge's towers and gatehouses mapped as buildings are left to the bridge: services/bridgeBuildings.js)
  if (includeBuildings && boundedFeatures?.length) {
    const left = leaveBridgeBuildings(boundedFeatures);
    boundedFeatures = left.features;
    if (left.passage) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Buildings: ${left.passage} a bridge road passes through left to the bridge (towers, gatehouses).`);
    if (left.towers) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Buildings: ${left.towers} inside a bridge's outline beside its road left to the bridge (towers).`);
  }
  if (includeBuildings && boundedFeatures?.length) {
    const b = td.bounds; const ws = td.width * computeSquareSize(td);
    const project = (lat, lng) => levelXY(b, lat, lng, ws);
    const unproject = (x, y) => levelLatLng(b, x, y, ws);
    buildingConflicts = resolveBuildingRoadConflicts(boundedFeatures, { project, unproject, urbanAt: buildUrbanRoadClassifier(boundedFeatures) });
    boundedFeatures = buildingConflicts.features;
    if (buildingConflicts.dropped.length || buildingConflicts.clipped.length || buildingConflicts.flagged.length) {
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Buildings on roads: ${buildingConflicts.dropped.length} ML outline(s) left out, ${buildingConflicts.clipped.length} OSM building(s) cut back from the lanes, ${buildingConflicts.flagged.length} largely on a road kept as mapped.`);
    }
  }
  const foundationInput = {
    ...td,
    osmFeatures: boundedFeatures,
    // (a given ground-class grid is of the uncropped area: classified again)
    groundClasses: didCropToSquare ? undefined : td.groundClasses,
  };

  // multi-storey car parks: the terrain graded to their flat ground deck
  let exportTerrainData = includeBuildings && shapeExtras
    ? await gradeGarageFootprints(foundationInput, isGarageFeature, { yieldFn: yield_ })
    : foundationInput;
  // A chunk beside finished neighbours starts on their ground: its heights are eased toward the neighbours' final
  // heights along the shared edges before anything is built, so its roads, sidewalks, buildings and every other
  // generated model are made on the ground the seam will have. (The blend after the terrain steps, below, then only
  // takes out what this chunk's own shaping changed again near the seam: millimetres. Until 2026-11-23 that later
  // blend did all of it, up to 0.25 m measured, and generated models near a seam stayed on the ground from before it.)
  if (seamBlend?.target && seamBlend?.weight) {
    if (exportTerrainData.heightMap.length === seamBlend.target.length) {
      const hm = Float32Array.from(exportTerrainData.heightMap); const T = seamBlend.target; const Wt = seamBlend.weight;
      let moved = 0; let maxD = 0;
      for (let k = 0; k < hm.length; k++) {
        const w = Wt[k]; if (!(w > 0) || !Number.isFinite(T[k])) continue;
        const d = (T[k] - hm[k]) * w; hm[k] += d; moved++; if (Math.abs(d) > maxD) maxD = Math.abs(d);
      }
      exportTerrainData = { ...exportTerrainData, heightMap: hm };
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: starting on the finished neighbours' ground: ${moved} grid point(s) eased toward their final heights before anything is built, at most ${maxD.toFixed(2)} m.`);
    } else {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: the neighbours' heights are ${seamBlend.target.length} points, this chunk's ${exportTerrainData.heightMap.length}: the seam is NOT blended (the chunks will not meet exactly).`);
    }
  }
  // (the neighbours' say at a point of this chunk: 1 in their kept part, falling to 0 across the seam's band)
  const seamWeightAt = seamBlend?.weight && exportTerrainData.heightMap.length === seamBlend.weight.length
    ? (() => { const Nw = exportTerrainData.width; const Wt = seamBlend.weight; return (x, y) => { const c = Math.round(x / squareSize + Nw / 2); const r = Math.round(Nw / 2 - 1 - y / squareSize); return c >= 0 && r >= 0 && c < Nw && r < Nw ? Wt[r * Nw + c] : 0; }; })()
    : null;
  const lat = center.lat.toFixed(4);
  const lng = center.lng.toFixed(4);
  const fallbackLevelName = `mapng_${lat}_${lng}`.replace(/-/g, '_').replace(/\./g, '_');
  const levelDisplayName = String(requestedLevelName || '').trim() || fallbackLevelName;
  const levelName = sanitizeLevelId(levelDisplayName || fallbackLevelName);
  if (!/^[a-z_][a-z0-9_]{0,63}$/.test(levelName)) {
    throw new Error(`Generated invalid BeamNG level id: ${levelName}`);
  }
  report('Choosing the regional look and road rules for this location…', 0.5);
  // The look (ground cover, signature trees, rocks, terrain detail textures,
  // water) follows the location (services/beamngRegion.js); an explicit
  // biomeId still wins (tests, tools).
  const regional = biomeId ? null : resolveRegionalBiome({
    lat: center.lat,
    lon: center.lng,
    meanHeightM: sampleMeanHeight(exportTerrainData),
    features: exportTerrainData.osmFeatures || [],
    mapAreaM2: (exportTerrainData.width * computeSquareSize(exportTerrainData)) ** 2,
    // (what covers the land: ESA WorldCover, read while generating)
    landCover: exportTerrainData.landCover || null,
  });
  const resolvedBiomeId = biomeId || regional.biomeId;
  const biome = getBeamNGBiomeById(resolvedBiomeId);
  if (!biome) {
    console.error(`${BEAMNG_EXPORT_SERVICE_LOG} Invalid biomeId.`, { biomeId: resolvedBiomeId });
    throw new Error(`Invalid BeamNG biome: ${resolvedBiomeId}`);
  }
  if (regional) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Regional look: ${biome.label} (${regional.reason}).`);
  // Road rules follow the export's location (driving side, signal cycle,
  // turn on red); the biome only picks visuals. Explicit options still win,
  // and the biome profile is the fallback when the location is unknown.
  const trafficProfile = getTrafficProfile(biome);
  const roadRules = await resolveRoadRulesAt(center.lat, center.lng);
  const resolvedCountry = typeof country === 'string' && country.trim().length > 0
    ? country.trim()
    : roadRules?.beamngCountry ?? trafficProfile.country;
  const resolvedRightHandDrive = typeof rightHandDrive === 'boolean'
    ? rightHandDrive
    : roadRules?.leftHandTraffic ?? trafficProfile.rightHandDrive;
  exportTerrainData.roadRules = {
    leftHandTraffic: resolvedRightHandDrive,
    euroSignals: !!roadRules?.euroSignals,
    countryCode: roadRules?.countryCode ?? null,
    region: roadRules?.region ?? null,
  };
  // (roads outside the Americas: the lane widths and edge strip usual there, for a map generated before
  // this, an uploaded OSM file, or map data added after Generate; a road tagged at Generate is left)
  {
    const narrowed = applyRegionalWidths(exportTerrainData.osmFeatures, roadRules);
    if (narrowed) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Road widths: ${narrowed} road(s) given the widths usual outside the Americas.`);
  }
  if (roadRules) {
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Road rules: ${roadRules.countryName} (${roadRules.countryCode}), ${resolvedRightHandDrive ? 'left' : 'right'}-hand traffic${roadRules.euroSignals ? ', EU signal cycle' : ''}.`);
  }
  const linkRegistry = createBeamNGLinkFileRegistry(levelName, { companions: SHAPE_IMPOSTER_FILES, textureTargets: TEXTURE_LINK_TARGETS });

  const size = exportTerrainData.width;
  const osmFeatureCount = Array.isArray(exportTerrainData.osmFeatures) ? exportTerrainData.osmFeatures.length : 0;
  const squareSize = computeSquareSize(exportTerrainData);
  setRoadEdgeMargin(exportTerrainData.width * squareSize);
  const halfExtent = (size / 2) * squareSize;
  const worldSize = size * squareSize;
  const terrainHeightRange = exportTerrainData.maxHeight - exportTerrainData.minHeight;
  // BeamNG TerrainBlock behaves poorly with maxHeight <= 0 (collision/road projection artifacts).
  const maxHeight = Math.max(1, Math.ceil(terrainHeightRange));

  let { position: spawnPosition, rotationMatrix: spawnRotationMatrix } =
    findSpawnPosition(exportTerrainData, center, squareSize);

  // DecalRoads are the only road system (BeamNG's own levels use them, and the
  // AI navgraph is built from them). Legacy 'architect' / 'mesh' values from
  // saved settings are treated as 'decal'.
  const includeRoads = roadType !== 'none';
  // the global 30 m holds nothing smaller than tens of metres: small relief by land cover and sharpened OSM cliffs,
  // on unbuilt ground only, before the roads are laid (they level their corridors over it) and before the ground is
  // taken as the level's own (sourceHeightMap). Never on the generated data itself: on the export's copy.
  let fineDetail = null;
  if (shapeDetail && terrainData?.coarseElevation && exportTerrainData.bounds) {
    const cliffLines = (exportTerrainData.osmFeatures || []).filter((f) => f.type === 'cliff').length;
    beginStep('detail', `Adding fine ground detail by land cover${cliffLines ? ` and sharpening ${cliffLines} mapped cliff line${cliffLines === 1 ? '' : 's'}` : ''} (global 30 m terrain)…`);
    await yield_();
    // (changed in place when the export already holds its own copy: no second full-size heightmap on 16k maps)
    const owned = exportTerrainData.heightMap !== terrainData?.heightMap;   // (Vue never proxies typed arrays)
    const d = addFineGroundDetail({ heightMap: exportTerrainData.heightMap, width: exportTerrainData.width, height: exportTerrainData.height, bounds: exportTerrainData.bounds, metersPerPixel: squareSize, osmFeatures: exportTerrainData.osmFeatures, inPlace: owned });
    exportTerrainData = { ...exportTerrainData, heightMap: d.heightMap };
    fineDetail = d.stats;
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Fine ground detail: ${(d.stats.share * 100).toFixed(0)}% of the terrain, up to ${d.stats.maxAdd.toFixed(2)} m; ${d.stats.cliffs} mapped cliff(s) sharpened.`);
  }
  // measured bridge heights (US lidar), read before the roads are laid out
  // (its own step, before the roads step begins: the road layout's time was
  // reported as the lidar's)
  let lidar = null;
  if (includeRoads && includeBridges && options.lidarDecks !== false && (options.structureSolver ?? 'v2') === 'v2') {
    beginStep('lidar', 'Reading measured bridge heights (US lidar survey)…');
    try {
      lidar = await prefetchLidarDecks(exportTerrainData, squareSize, options, (k, n) => report(`Reading measured bridge heights (US lidar survey): node ${k + 1} of ${n}…`, n ? k / n : 0));
    } catch (err) {
      lidar = { skipped: `the survey could not be read (${err?.message || err})` };
    }
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Lidar decks: ${lidar.skipped ? `skipped: ${lidar.skipped}` : `${lidar.dataset}, ${lidar.nodes} nodes, ${(lidar.bytes / 1e6).toFixed(1)} MB, ${lidar.points} points; datum ${lidar.datum.scale === 1 ? 'm' : 'ft'} ${lidar.datum.offset >= 0 ? '+' : ''}${lidar.datum.offset.toFixed(2)} m (spread ${lidar.datum.spread.toFixed(2)} m)`}`);
  }
  if (includeRoads) {
    const roadFeatureCount = (exportTerrainData.osmFeatures || []).filter((f) => f.type === 'road').length;
    beginStep('roads', `Laying out ${roadFeatureCount} OSM roads: DecalRoads, lane markings, junctions, bridge decks and tunnels${shapingOptions.terrain && shapingOptions.roads ? ', and shaping the terrain under them' : ' (terrain under them left as it is)'}…`);
    await yield_();
  }
  // the ground before any grading: where the sea really is (a cut below sea
  // level is no sea)
  const sourceHeightMap = exportTerrainData.heightMap;

  // Each part of laying the roads has its own line under the progress bar, and the bar moves by how long each
  // took on a dense 8 km downtown (Chicago's Loop, 470 s in all: scratch/memprobe). The road generator names the
  // part it starts (decalRoadSteps' yields); the rest are named here.
  const ROAD_PARTS = {
    network: ['Joining the roads into one network…', 0],
    crossings: ['Finding where roads cross over and under each other…', 0.02],
    tunnels: ['Planning tunnels and their approaches…', 0.05],
    bridges: ['Working out which roads are bridges…', 0.09],
    heights: ['Setting road heights along the whole network (bridges, ramps, junctions)…', 0.12],
    surfaces: ['Drawing the road surfaces and lane markings…', 0.32],
    junctions: ['Painting junction markings (stop lines, crosswalks)…', 0.33],
    cutting: ['Trimming paint and surfaces where roads meet…', 0.335],
    terrain: ['Shaping the terrain under the roads…', 0.34],
    railways: ['Laying railway track…', 0.41],
    beds: ['Carving riverbeds and lake beds under the bridges…', 0.43],
    styles: ['Choosing bridge styles (arches, trusses, cables) and fitting buildings to bridges…', 0.59],
    bridgeModels: ['Building bridge models: {done} of {n}…', 0.61],
    tunnelModels: ['Building tunnel models…', 0.995],
  };
  const roadPart = (key, values = {}) => {
    if (currentStep?.phase !== 'roads') return null;
    const [text, at] = ROAD_PARTS[key] || [];
    if (text) report(text.replace(/\{(\w+)\}/g, (_, k) => values[k] ?? ''), at + (values.share || 0));
    // (a moment for the line to reach the window, where the export runs on: the generator yields after it already)
    return yield_();
  };
  const decalRoads = includeRoads
    ? await generateDecalRoadsYielding(exportTerrainData, squareSize, yield_, { onStatus: roadPart, raisedFootways: includeSidewalks, sidewalkStrips, junctionMouths: options.junctionMouths, roadsFollowSurvey: options.roadsFollowSurvey !== false, structureSolver: options.structureSolver, includeBridges, includeTunnels, includeDams: includeBuildings && options.includeDams !== false, includeRailways: options.includeRailways !== false, shaping: shapingOptions, lidar: lidar?.grid ? lidar : null, rawAt: rawAtWorld, keepSeamRoads: keepFinalHeights, seam: seamRoads && seamWeightAt ? { lookup: seamRoads, weightAt: seamWeightAt } : null, levelTunnels })
    : [];
  // Bridges: decks for the bridge roads; nothing ground-bound (sidewalks,
  // props, lamps) is built along them, nothing tall stands up into them.
  // Structure solver v2 terrain (stage E), behind a test switch until the
  // bridge and tunnel objects come from the solver too: the terrain the
  // solved roads need, composed and written in one pass over the result.
  const sg = decalRoads.structureGraph;
  // v2: bridge decks from the solver's deck stretches, every road decal at
  // its solved height (the terrain is composed just below)
  await roadPart('terrain');
  if (options.structureSolver === 'v2' && sg?.classes) {
    // the solver's widths up to the widths the roads are drawn at (shoulders,
    // parking lanes): the terrain cores and decks must cover the drawn road
    const drawnHalf = new Map();
    for (const cw of decalRoads.carriageways || []) drawnHalf.set(cw.owner, Math.max(drawnHalf.get(cw.owner) || 0, cw.half || 0));
    for (const e of sg.edges) { const h = drawnHalf.get(e.seg); if (h > e.half) e.half = h; }
    // (the carriageways with a sidewalk or a curb built along them, for their heights below: streetSides; a town street
    // with a sidewalk or a bare curb, a curbed one only with a sidewalk (bare curbs outside town floated, the deck car park); a footway beside a mountain highway counted as its sidewalk
    // moved the highway's edges, creases all along it (Zion in the sweep))
    const sidewalkOwners = new Set();
    if (includeSidewalks && shapingOptions.terrain && shapingOptions.roads && Array.isArray(decalRoads.carriageways)) {
      const open = decalRoads.carriageways.filter((cw) => !cw.bridge && !cw.tunnel && cw.nodes?.length >= 2);
      const sides = streetSides(open, sidewalkFootways(exportTerrainData.osmFeatures, (p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)));
      for (const cw of open) { const sd = sides.get(cw); const w = sd ? Math.max(sd.left || 0, sd.right || 0) : 0; if ((cw.urban && w > 0) || (cw.curbed && w > CURB_ONLY_M)) sidewalkOwners.add(cw.owner); }
    }
    // (a dam with a road on it shaped round that road: services/dams.js)
    // (and one nothing drives over: the path or service road along its crest, else its own line: dams.js)
    if (sg.dams?.length) {
      assignDamAxes(sg, decalRoads.pedestrianStreets || []);
      // (and its top's ends at the banks' ground: no kerb across the road where it comes onto the dam)
      settleDamEnds(sg.dams, (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize));
    }
    const decks = decksFromSolver(sg);
    const parts = decks.flatMap((d) => d.parts);
    sg.built = true;
    decalRoads.bridges.decks = decks;
    decalRoads.bridges.roadLines = roadLinesFromSolver(sg);
    decalRoads.bridges.partInfo = parts.map((p) => ({ ...p.osm, structure: p.structure ?? null, landing: false, carried: false }));
    // the carriageways on the solver's decks are bridges: split where a
    // road's deck stretch begins and ends (today's builder flags them as it
    // lays them; a v2 deck's road came out as ground: sidewalks and quays
    // built beside the deck, rivers cut under every bridge)
    if (Array.isArray(decalRoads.carriageways)) {
      const split = splitOnDecks(decalRoads.carriageways, parts, sg.edges);
      decalRoads.carriageways.splice(0, decalRoads.carriageways.length, ...split);
    }
    // (tunnels still come from today's builder: their roads keep its heights)
    const applied = applySolvedHeights(decalRoads, sg, { skipOwners: new Set(decalRoads.tunnels?.bySeg?.keys?.() || []) });
    // (and the carriageways with sidewalks along them (only those: the curbs, verges and edges of other roads read them
    // too, and moved they made spikes and creases in the sweep; not on decks or in tunnels), where the ground is composed to the
    // solved heights: left at the ground they were laid on, a road the solver lifted over the levelled ground had its
    // sidewalks 0.9 m under it, a slot along both edges (Sabile's Meza iela on 30 m data, 2026-11-27))
    const cwApplied = Array.isArray(decalRoads.carriageways) && shapingOptions.terrain && shapingOptions.roads
      ? applySolvedHeights([{ __items: decalRoads.carriageways.filter((cw) => !cw.bridge && !cw.tunnel && !cw.carried && sidewalkOwners.has(cw.owner)).map((cw) => ({ __owner: cw.owner, nodes: cw.nodes })) }], sg, { skipOwners: new Set(decalRoads.tunnels?.bySeg?.keys?.() || []), groundOnly: true })
      : { nodes: 0 };
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Structure solver v2: ${decks.length} deck(s) of ${parts.length} part(s); ${applied.nodes} road nodes in ${applied.decals} decals at their solved heights; ${cwApplied.nodes} carriageway node(s) with them (sidewalks and curbs follow).`);
    await yield_();
  }
  if ((options.structureSolver === 'v2-terrain' || options.structureSolver === 'v2') && sg?.classes) {
    const t0 = performance.now();
    // (the ground today's tunnels dug out, their cuttings, is theirs: only a
    // road's own surface is composed over it; their fill and cover is
    // composed as any ground)
    const tunnelGraded = decalRoads.tunnels?.graded;
    // (on worker threads in bands of rows where there are some: services/composeWorker.js; the same result. The
    // keep / tube tests go with the pixel sets they test, which the workers take as masks)
    const composed = await composeTerrainParallel(sg, {
      heightMap: exportTerrainData.heightMap, width: exportTerrainData.width, height: exportTerrainData.height,
      worldSize: exportTerrainData.width * squareSize, minHeight: Number(exportTerrainData.minHeight) || 0,
      keep: tunnelGraded?.size ? (idx) => tunnelGraded.has(idx) : null,
      keepSet: tunnelGraded?.size ? tunnelGraded : null,
      tube: decalRoads.tunnels?.tube?.size ? (idx) => decalRoads.tunnels.tube.has(idx) : null,
      tubeSet: decalRoads.tunnels?.tube?.size ? decalRoads.tunnels.tube : null,
      inside: decalRoads.tunnels?.inside?.size ? decalRoads.tunnels.inside : null,
      skip: sg.shaping?.skip || null,
    });
    const hm = heightMapEditor(exportTerrainData);
    // (nothing composed inside a dam: the terrain there as the data has it)
    const inDam = sg.dams?.length ? (() => {
      const W = exportTerrainData.width; const H = exportTerrainData.height; const ws = W * squareSize;
      return (idx) => damAt(sg.dams, ((idx % W) / W - 0.5) * ws, (0.5 - (Math.floor(idx / W) + 1) / H) * ws);
    })() : null;
    composed.apply((idx, v) => { if (!inDam?.(idx)) hm.set(idx, v); });
    sg.terrain = { ...composed.stats, ms: Math.round(performance.now() - t0) };
    sg.terrain.surface = checkRoadSurface(sg.previewLines || [], (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize));
    if (globalThis.__MAPNG_STRUCT_DEBUG) globalThis.__MAPNG_STRUCT_DEBUG(sg, { decalRoads, groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize) });
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Structure solver v2 terrain: ${composed.stats.pixels} pixels in ${composed.stats.corridors} corridors, ${composed.stats.capped} held under decks, ${sg.terrain.ms} ms.`);
    await yield_();
  }
  // Railways (services/railways.js, railTrack.js): the track on the solved
  // profiles, the crossings' surfaces and the trams in their streets
  let railways = null;
  if (options.structureSolver === 'v2' && sg?.railSegments && sg.classes && sg.profile) {
    try {
      await roadPart('railways');
      railways = buildLevelRailways(sg, exportTerrainData, squareSize, levelName);
      // the barriers at the level crossings, arms raised (levelCrossingBarriers.js; their meshes go with the sidewalk tiles)
      railways.barriers = levelCrossingBarriers(sg, [...(sg.railCrossings || []), ...(sg.railUnjoined || [])], {
        tagsOf: (e) => sg.railSegments?.[e.seg]?.tags || {}, leftHand: !!exportTerrainData.roadRules?.leftHandTraffic, pathClasses: PATH_HIGHWAYS,
        nodes: (exportTerrainData.osmFeatures || []).filter((f) => f.type === 'level_crossing' && f.geometry?.length).map((f) => { const [x, y] = geoToWorldPoint(f.geometry[0].lat, f.geometry[0].lng, exportTerrainData, squareSize, 0); return { x, y, tags: f.tags || {} }; }),
        log: (msg) => console.log(`${BEAMNG_EXPORT_SERVICE_LOG} ${msg}`),
      });
      if (railways.decals.length) decalRoads.push({ class: 'SimGroup', name: 'railways', persistentId: generatePersistentId(), __parent: 'Decal_Roads', __items: railways.decals });
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Railways: ${railways.stats.trackKm} km of track, ${railways.daes.length} object(s), ${railways.stats.triangles} triangles, ${railways.stats.crossings} road level crossing(s), ${railways.stats.pathCrossings ?? 0} path crossing(s) (paths over the line at grade, ones a road's node shares too), ${railways.stats.streetTramKm} km of tram in streets.`);
    } catch (err) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Railway track skipped: ${err?.message || err}`);
      railways = null;
    }
    await yield_();
  }
  const bridgeDecks = decalRoads.bridges?.decks || [];
  // Tunnels likewise: no sidewalks, lamps or props inside, nothing standing
  // in a tube, a headwall or a cutting's walls (the hill over it is free).
  const tunnelList = decalRoads.tunnels?.tunnels || [];
  const groundCarriageways = (decalRoads.carriageways || []).filter((cw) => !cw.bridge && !cw.tunnel);
  // (the cul-de-sacs' rings: in the sidewalks, the ground keep-offs and the paint under roads; not where things are
  // built along a street: lamps, props, signs, the spawn)
  const turningRings = decalRoads.turningCircles || [];
  const groundWithRings = turningRings.length ? [...groundCarriageways, ...turningRings] : groundCarriageways;
  // (service roads and cycleways with their own sidewalk tagged: the sidewalk builder's alone, not streets for lamps,
  // signs or props)
  // (each point at the finished ground's height, the ground the way's own decal lies on: at the surveyed height the
  // slab beside a cycleway under a railway's raised approach graded a 6.8 m trench into it (Amsterdam Centraal, sweep
  // 2026-11-24), the cycle path itself still on top)
  // (and the bank test again on the shaped ground: on coarse elevation a railway's embankment is only raised by the
  // shaping, after the first test on the surveyed ground; t30 Amsterdam Centraal)
  const shapedAt = (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize);
  const sidewalkWays = (decalRoads.sidewalkWays || []).flatMap((w) => sidewalkPieces(w.nodes, w.half, w.tags, shapedAt)
    .map((piece, k) => ({ ...w, owner: `${w.owner}_${k}`, tags: piece.tags, nodes: piece.nodes.map((p) => [p[0], p[1], shapedAt(p[0], p[1]), p[3]]) })));
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Sidewalks: ${sidewalkWays.length ? `${sidewalkWays.length} piece(s) of service road or cycleway with a sidewalk of their own tagged (${[...new Set(sidewalkWays.map((w) => w.highway))].join(', ')}) built along like streets` : 'no service road or cycleway tags a sidewalk of its own'}.`);
  // (a railway's track bed: no road sign stands on it. A road curving beside a line put its chevrons on the track,
  // and a sign at a junction by a level crossing stood between the rails)
  const nearRail = railways?.lines?.length ? buildClearanceIndex(railways.lines) : null;
  const onRailBed = (x, y) => !!nearRail && nearRail(x, y, 0.5);
  const underDeck = (x, y, z, zTop, margin) => (bridgeDecks.length > 0 && hitsDeck(bridgeDecks, x, y, z, zTop, margin))
    || (tunnelList.length > 0 && hitsTunnel(tunnelList, x, y, z, zTop));
  // the spawn on a drawn road, not on the OSM line 3 m over the terrain (the
  // road nearest the centre was Zion's tunnel: the car dropped onto the cliff
  // over it)
  // (a shaped level: the spawn on the footprint, on ground)
  const offShape = footprint
    ? (x, y) => { const N = footprint.size; const i = Math.floor(x / squareSize + N / 2); const j = Math.floor(y / squareSize + N / 2); return !footprint.keepSquare(i, j); }
    : null;
  const roadSpawn = findRoadSpawn(groundCarriageways, (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize), offShape ? (x, y, z, zt) => offShape(x, y) || underDeck(x, y, z, zt) : underDeck, { leftHandTraffic: resolvedRightHandDrive });
  if (footprint) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Shape: spawn ${roadSpawn ? 'on a road inside the footprint' : 'not found on a road inside the footprint (the fallback stands)'}.`);
  if (roadSpawn) ({ position: spawnPosition, rotationMatrix: spawnRotationMatrix } = roadSpawn);
  await yield_();
  await roadPart('beds');
  // water under the decks: its bed carved there (the elevation data often
  // holds the deck itself, a dam the river hid in), before the bridges are
  // built over it (their arches spring from the bed)
  // (each part's drawn half widths per point: decks widen where they join and fork)
  for (const d of bridgeDecks) deckEdges(d).forEach((e, i) => { d.parts[i].halfL = e.hl; d.parts[i].halfR = e.hr; });
  let underDeckBeds = 0;
  let lampGlowCount = 0;   // (street lamps' night glows, lampGlow.js)
  // the ground roads the rivers keep off and the lake beds' quays (a deck's
  // stretch is no ground carriageway: splitOnDecks)
  const riverRoads = () => groundWithRings.map((c) => ({ points: c.nodes, half: c.half }));
  let deckCover = null;
  const W0 = exportTerrainData.width; const H0 = exportTerrainData.height;
  if (bridgeDecks.length > 0) {
    const W = W0; const H = H0; const worldSize = W * squareSize;
    const covered = new Uint8Array(W * H);
    for (const d of bridgeDecks) {
      const edges = deckEdges(d);
      d.parts.forEach((p, pi) => {
        for (let i = 0; i + 1 < p.xy.length; i++) {
          const [ax, ay] = p.xy[i]; const [bx, by] = p.xy[i + 1];
          const reach = Math.max(edges[pi].hl[i], edges[pi].hr[i], edges[pi].hl[i + 1], edges[pi].hr[i + 1]) + PARAPET_W_M + 1;
          const L = fastHypot(bx - ax, by - ay); const n = Math.max(1, Math.ceil(L / (squareSize * 0.5)));
          for (let k = 0; k <= n; k++) {
            const x = ax + ((bx - ax) * k) / n; const y = ay + ((by - ay) * k) / n;
            const cc = (x / worldSize + 0.5) * W; const rr = ((0.5 - y / worldSize) * H - 1); const rp = reach / squareSize;
            for (let r = Math.max(0, Math.floor(rr - rp)); r <= Math.min(H - 1, Math.ceil(rr + rp)); r++) {
              for (let c = Math.max(0, Math.floor(cc - rp)); c <= Math.min(W - 1, Math.ceil(cc + rp)); c++) if (fastHypot(c - cc, r - rr) <= rp) covered[r * W + c] = 1;
            }
          }
        }
      });
    }
    deckCover = covered;
  }
  // the rivers planned once, on the ground before any bed is dug (planned
  // after the lake beds, a canal through a lake took its surface from the
  // bed: 1.3 m under the lake beside it)
  let riverPlan = null;
  if (includeWater) {
    try {
      riverPlan = planRivers({
        features: exportTerrainData.osmFeatures || [],
        toWorld: (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0),
        heightAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
        roads: riverRoads(),
      });
      // (a test hook, as __MAPNG_STRUCT_DEBUG: the planned rivers)
      if (typeof globalThis.__MAPNG_RIVER_DEBUG === 'function') globalThis.__MAPNG_RIVER_DEBUG(riverPlan);
    } catch (err) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Rivers not planned: ${err?.message || err}`);
    }
  }
  // the deck's own shape in the elevation data levelled away under it (a dam
  // over the sea, a lake, a valley), its ends on their abutments' fill left
  let levelledUnderDecks = 0;
  const loweredUnderDecks = new Set();   // (for the remnant fill after the beds)
  if (bridgeDecks.length > 0 && shapingOptions.terrain && shapingOptions.bridges) {
    try {
      // where water lies beside a deck: the sea, a lake, a river's width
      const seaLocal = -(Number(exportTerrainData.minHeight) || 0) + (Number(seaLevelOffset) || 0);
      const lakePolys = includeWater ? planLakes({
        features: exportTerrainData.osmFeatures || [],
        toWorld: (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0),
        heightAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
      }).lakes.map((l) => l.poly) : [];
      const riverSegs = (riverPlan?.rivers || []).flatMap((r) => r.nodes.slice(0, -1).map((a, i) => [a, r.nodes[i + 1]]));
      // (river segments by grid cell, each over its box padded by its own reach: a point looks only at its cell's,
      // the same answer as asking every segment; it ran for every pixel under a city's decks)
      const RIVER_CELL = 32;
      const riverCells = new Map();
      for (const seg of riverSegs) {
        const [a, b] = seg; const r = Math.max(a[3] || 0, b[3] || 0) / 2 + 1 + 1e-6;
        if (!Number.isFinite(r)) { riverCells.clear(); riverCells.set('all', riverSegs); break; }
        for (let gx = Math.floor((Math.min(a[0], b[0]) - r) / RIVER_CELL); gx <= Math.floor((Math.max(a[0], b[0]) + r) / RIVER_CELL); gx++) {
          for (let gy = Math.floor((Math.min(a[1], b[1]) - r) / RIVER_CELL); gy <= Math.floor((Math.max(a[1], b[1]) + r) / RIVER_CELL); gy++) {
            const k = `${gx},${gy}`; if (!riverCells.has(k)) riverCells.set(k, []); riverCells.get(k).push(seg);
          }
        }
      }
      const riversAt = (x, y) => riverCells.get('all') || riverCells.get(`${Math.floor(x / RIVER_CELL)},${Math.floor(y / RIVER_CELL)}`) || [];
      const wet = (x, y) => {
        if (getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize) <= seaLocal + 0.5) return true;
        if (lakePolys.some((p) => p.contains(x, y))) return true;
        return riversAt(x, y).some(([a, b]) => {
          const vx = b[0] - a[0]; const vy = b[1] - a[1]; const L2 = vx * vx + vy * vy || 1e-9;
          const t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / L2));
          return fastHypot(a[0] + vx * t - x, a[1] + vy * t - y) <= (a[3] + (b[3] - a[3]) * t) / 2 + 1;
        });
      };
      // (ground roads and their sidewalks keep their ground)
      const keepRoads = buildCarriagewayIndex(groundWithRings.map((cw) => ({ ...cw, half: (cw.half || 3) + LAKE_KEEP_M })));
      const lev = levelUnderDecks(bridgeDecks, {
        heightMap: exportTerrainData.heightMap, width: W0, height: H0, worldSize: W0 * squareSize, minHeight: Number(exportTerrainData.minHeight) || 0,
      }, (x, y) => isOnOtherCarriageway(keepRoads, x, y, 0, () => false), PARAPET_W_M, wet);
      const hmLev = heightMapEditor(exportTerrainData);
      lev.apply((idx, v) => hmLev.set(idx, v));
      for (const i of lev.indices()) loweredUnderDecks.add(i);
      levelledUnderDecks = lev.pixels;
    } catch (err) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Levelling under decks skipped: ${err?.message || err}`);
    }
  }
  // every river's channel (beamngWater.js carveRiverChannels): the elevation data holds its surface, not its bed
  // (terrain shaping on only: with it off the terrain stays as surveyed; run regardless, the sweep's untouched and
  // noshape cells grew spikes and creases along every stream, 2026-11-24)
  if (includeWater && shapeExtras && riverPlan?.rivers?.length) {
    try {
      // (8 m clear of every ground road's edge: a canal beside a quay street is already a sunken channel the survey
      // shows, and dug deeper it made folds beside the street: the sweep's w_amsterdam, 2026-11-24)
      const chKeep = buildCarriagewayIndex(groundWithRings.map((cw) => ({ ...cw, half: (cw.half || 3) + CHANNEL_ROAD_CLEAR_M })));
      const ch = carveRiverChannels(riverPlan.rivers, {
        heightMap: exportTerrainData.heightMap, width: W0, height: H0, worldSize: W0 * squareSize, minHeight: Number(exportTerrainData.minHeight) || 0,
      }, (x, y) => isOnOtherCarriageway(chKeep, x, y, 0, () => false));
      const hmCh = heightMapEditor(exportTerrainData);
      ch.apply((idx, v) => hmCh.set(idx, v));
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} River channels: ${ch.pixels} grid point(s) lowered under ${riverPlan.rivers.length} river piece(s) (bed to its depth under the surface, at most ${CHANNEL_BED_MAX_M} m; ground roads kept).`);
    } catch (err) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} River channels skipped: ${err?.message || err}`);
    }
  } else {
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} River channels: none carved (${!includeWater ? 'water off' : !shapeExtras ? 'terrain shaping off: the terrain as surveyed' : 'no river pieces planned'}).`);
  }
  if (includeWater && shapeExtras && deckCover && riverPlan) {
    try {
      const W = W0; const H = H0; const worldSize = W * squareSize;
      const covered = deckCover;
      const heightAt = (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize);
      const toWorld = (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0);
      const { rivers } = riverPlan;
      // (ground roads and a margin keep their ground: quays, a bridge's approach)
      const bedKeep = buildCarriagewayIndex(groundWithRings.map((cw) => ({ ...cw, half: (cw.half || 3) + LAKE_KEEP_M })));
      // (under a deck: the approach road and its sidewalks, no quay margin past them)
      const bedKeepTight = buildCarriagewayIndex(groundWithRings.map((cw) => ({ ...cw, half: (cw.half || 3) + 2.5 })));
      const { lakes } = planLakes({ features: exportTerrainData.osmFeatures || [], toWorld, heightAt });
      const beds = carveWaterUnderDecks({ rivers, lakes }, {
        heightMap: exportTerrainData.heightMap, width: W, height: H, worldSize, minHeight: Number(exportTerrainData.minHeight) || 0,
      }, (idx) => covered[idx] === 1, (x, y) => isOnOtherCarriageway(bedKeep, x, y, 0, () => false),
      // (under a deck only the approach road and its sidewalks: the quay margin left a dam at the bridge's ends)
      (x, y) => isOnOtherCarriageway(bedKeepTight, x, y, 0, () => false));
      const hmBed = heightMapEditor(exportTerrainData);
      beds.apply((idx, v) => hmBed.set(idx, v));
      for (const i of beds.indices()) loweredUnderDecks.add(i);
      underDeckBeds = beds.pixels;
      // single pixels left standing among the lowered ones (shards on the banks)
      const toW = (c, r) => [((c / W) - 0.5) * worldSize, (0.5 - (r + 1) / H) * worldSize];
      const rem = fillRemnants(exportTerrainData.heightMap, W, H, loweredUnderDecks, {
        keep: (c, r) => { const [x, y] = toW(c, r); return isOnOtherCarriageway(bedKeep, x, y, 0, () => false); },
      });
      rem.apply((idx, v) => hmBed.set(idx, v));
      underDeckBeds += rem.pixels;
      if (sg) sg.underDeckBeds = beds.pixels;
    } catch (err) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Water beds under decks skipped: ${err?.message || err}`);
    }
  }
  await roadPart('styles');
  // what each bridge is (bridgeStyles.js): from its road's tags or its outline's
  const bridgeOutlines = (exportTerrainData.osmFeatures || [])
    .filter((f) => f.type === 'bridge_infra' && f.geometry?.length > 2)
    .map((f) => ({ ring: f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)), tags: f.tags || {} }));
  const styledBridges = styleDecks(bridgeDecks, { outlines: bridgeOutlines, groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize) });
  // buildings that are part of a bridge (a drawbridge's tower houses, services/bridgeTowers.js): their
  // houses at the deck's height (copies of their features for the building pass), their piers drawn
  // with the bridge
  const bridgeTowers = bridgeDecks.length ? findBridgeTowers({
    buildings: (exportTerrainData.osmFeatures || [])
      .filter((f) => f.type === 'building' && f.geometry?.length > 2)
      .map((f) => ({ f, ring: f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)) })),
    outlines: bridgeOutlines,
    decks: bridgeDecks,
    groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
    wetAt: buildWaterLookup(exportTerrainData, squareSize),
  }) : [];
  const bridgeTowerHouses = bridgeTowers.length ? new Map(bridgeTowers.map((t) => [t.f, { ...t.f, tags: towerHouseTags(t) }])) : null;
  // buildings over tunnel portals (services/portalBuildings.js): on the portal, the bores opening under
  // them, not walls down to the road across the mouth
  const portalBuildings = tunnelList.length ? findPortalBuildings({
    buildings: (exportTerrainData.osmFeatures || [])
      .filter((f) => f.type === 'building' && f.geometry?.length > 2 && !bridgeTowerHouses?.has(f))
      .map((f) => ({ f, ring: f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)) })),
    tunnels: tunnelList,
    groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
  }) : [];
  if (portalBuildings.length) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Buildings over tunnel portals: ${portalBuildings.length}, raised onto the portals (${portalBuildings.map((pb) => `${pb.f.id} on ${pb.tunnel}`).join(', ')}).`);
  // buildings a raised deck runs over (a viaduct's arches, a station under its tracks): held under the deck
  // (buildingsUnderDecks.js). Not the ones already raised onto a deck or a portal.
  const UNDER_DECK_DEPTH_M = 2.2;   // (a road deck's slab and girders, as beamngBridges.js)
  let underDeckBuildings = null;
  if (includeBuildings !== false && (bridgeDecks.length || railways?.lines?.some((l) => l.bridge))) {
    try {
      const overhead = [
        ...bridgeDecks.flatMap((d) => (d.parts || []).filter((p) => p.xy?.length > 1 && p.z?.length === p.xy.length).map((p) => ({ xy: p.xy, z: Array.from(p.z, (z) => z - (p.depth ?? UNDER_DECK_DEPTH_M)) }))),
        ...(railways?.lines || []).filter((l) => l.bridge && l.z?.length === l.points.length).map((l) => ({ xy: l.points, z: l.z.map((z) => z - RAIL_DEPTH_M - 1) })),   // (the rail's top: its bed, then the deck's slab)
      ];
      // (the tower houses are a Map: its keys are the buildings)
      const taken = new Set([...(bridgeTowerHouses?.keys() || []), ...portalBuildings.map((pb) => pb.f)]);
      const res = buildingsUnderDecks((exportTerrainData.osmFeatures || []).filter((f) => f?.type === 'building' && !taken.has(f)), overhead, {
        toXY: (p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0),
        groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
      });
      if (res.replace.size) { underDeckBuildings = res.replace; console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Buildings under raised decks: ${res.capped} held under the deck, ${res.left} with no room left out.`); }
    } catch (err) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Buildings under decks not checked: ${err?.message || err}`);
    }
  }
  const liftedBuildings = bridgeTowerHouses || portalBuildings.length || underDeckBuildings ? new Map([...(underDeckBuildings || []), ...(bridgeTowerHouses || []), ...portalBuildings.map((pb) => [pb.f, { ...pb.f, tags: portalBuildingTags(pb) }])]) : null;
  for (const t of bridgeTowers) (t.deck.towers ||= []).push(t);
  if (bridgeTowers.length) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Bridge tower houses: ${bridgeTowers.length} (${bridgeTowers.filter((t) => t.pier).length} on piers of their own).`);
  linkCrossings(bridgeDecks, { roads: groundCarriageways.map((cw) => ({ xy: cw.nodes, half: cw.half })) });
  // (a deck arch's road on its vault: a thin slab, no girders in the vault)
  thinArchDecks(bridgeDecks);
  if (styledBridges) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Bridge styles: ${bridgeDecks.filter((d) => d.style).map((d) => d.style.type).join(', ')}.`);
  // sidewalks mapped on a bridge: its deck wide enough, the parapets outside them
  if (includeSidewalks) widenDecksForSidewalks(bridgeDecks, buildDeckPaths(exportTerrainData, squareSize));
  // (a bridge mapped as a way per carriageway or deck: one steel arch or truss over them all; after the
  // widths are final, its ribs outside the outer edges)
  const archTwins = linkArchCrossings(bridgeDecks, { groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize) });
  if (archTwins) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Bridge arches/trusses over twin decks: ${archTwins} run(s) drawn under their crossing's one structure.`);
  const bridgeDaes = await generateBridgeDAEs(
    bridgeDecks,
    (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
    decalRoads.bridges?.roadLines || [],
    // the drawn ground roads (a deck's parapet standing on one at its height,
    // where the street climbs onto the deck, is left out)
    groundCarriageways.map((cw) => ({ xy: cw.nodes.map((nd) => [nd[0], nd[1]]), z: cw.nodes.map((nd) => nd[2]), half: cw.half })),
    // dams' crest tops (their walls are in the building tiles)
    (decalRoads.structureGraph?.dams || []).map((d) => damTopGeometry(d)),
    { onDeck: async (i, n) => { roadPart('bridgeModels', { done: i, n, share: (0.385 * i) / Math.max(1, n) }); await yield_(); } },
  );
  if (bridgeDecks.length > 0) {
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Bridges: ${bridgeDecks.length} deck(s), ${decalRoads.bridges?.ramps ?? 0} approach embankment(s), ${bridgeDaes.reduce((n, d) => n + d.triangles, 0)} triangles, one object per bridge.`);
  }
  await yield_();
  await roadPart('tunnelModels');
  const tunnelDaes = generateTunnelDAEs(tunnelList);
  await yield_();
  const tunnelGroups = buildTunnelGroups(tunnelList, tunnelDaes, levelName);
  if (tunnelList.length > 0) {
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Tunnels: ${tunnelList.length} bored, ${tunnelDaes.length} object(s), ${tunnelDaes.reduce((n, d) => n + d.triangles, 0)} triangles, ${tunnelGroups.lightCount} lights, ${tunnelGroups.zoneCount} zones.`);
  }
  if (includeRoads && includeSidewalks) {
    beginStep('sidewalks', `Building sidewalks, curbs and ramps along ${groundCarriageways.length} carriageways${bridgeDecks.length ? ` (${bridgeDecks.length} bridge decks built)` : ''}…`);
    await yield_();
  }
  // the ground under each cul-de-sac to its plane, before the sidewalks grade round it (turningCircles.js)
  if (turningRings.length && shaping.roads) {
    const hmTc = heightMapEditor(exportTerrainData);
    const streetsIdx = buildCarriagewayIndex(groundCarriageways);
    let tcPx = 0;
    for (const ring of turningRings) {
      tcPx += gradeTurningCircle(ring.tc, {
        hm: hmTc, W: exportTerrainData.width, H: exportTerrainData.height, sq: squareSize,
        minHeight: Number(exportTerrainData.minHeight) || 0,
        // (another street's ground beside it is that street's)
        keep: (x, y) => isOnOtherCarriageway(streetsIdx, x, y, 0.5, (o) => o === ring.tc.street.owner),
      });
    }
    if (tcPx) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Cul-de-sacs: ${tcPx} grid point(s) graded under ${turningRings.length} bulb(s).`);
  }
  // (the lakes as the water step plans them, their beds dug after the sidewalks: no paving over them. The mapped-water
  // filter alone let a lake through (Zion), and paving over its dug bed floated metres up)
  const sidewalkLakeRings = includeRoads && includeSidewalks && includeWater ? (() => {
    try {
      return planLakes({
        features: exportTerrainData.osmFeatures || [],
        toWorld: (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0),
        heightAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
      }).lakes.map((l) => l.poly?.outer).filter((r) => r?.length > 2);
    } catch { return []; }
  })() : [];
  // (the sea floor that the water step lowers further on, worked out once: no ground for a pier to follow, and no
  // paving over it)
  const sidewalkSeaPlan = includeRoads && includeSidewalks ? (() => { try { return lowerSeabed({
            heightMap: exportTerrainData.heightMap, width: exportTerrainData.width, height: exportTerrainData.height,
            minHeight: Number(exportTerrainData.minHeight) || 0, worldSize: exportTerrainData.width * squareSize,
          }, exportTerrainData.landCover, -(Number(exportTerrainData.minHeight) || 0) + (Number(seaLevelOffset) || 0), { coarse: !!terrainData?.coarseElevation, coast: coastLinesOf(exportTerrainData, squareSize) }); } catch { return null; } })() : null;
  // (where a path crosses the line at grade, its paving goes on over the bed up to the rails, flush, railTrack.js)
  const sidewalkCrossingPads = includeRoads && includeSidewalks && decalRoads.structureGraph?.railPathCrossings?.length
    ? pathCrossingPads(decalRoads.structureGraph, { tagsOf: (e) => decalRoads.structureGraph.railSegments?.[e.seg]?.tags || {}, bedHalf: (t) => railHalfWidth(t) + RAIL_BED_PAD_M + 0.3 })
    : [];
  if (sidewalkCrossingPads.length) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Sidewalks: ${sidewalkCrossingPads.length} path crossing pad(s): the path's paving carried over the track bed up to the rails, flush with the crossing, each rail strip (${sidewalkCrossingPads.reduce((a, p) => a + p.strips.length, 0)} in all) left clear.`);
  // (a probe's hook: the pads as planned, e.g. scratch/splat/padsdump.mjs; off unless set)
  globalThis.__MAPNG_PADS_DUMP?.(sidewalkCrossingPads);
  const sidewalkRailBeds = includeRoads && includeSidewalks ? railBedRings(exportTerrainData.osmFeatures, (p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)) : [];
  if (includeRoads && includeSidewalks) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Sidewalks: ${sidewalkRailBeds.length} at-grade track bed piece(s) kept clear of raised slabs (a path or sidewalk crossing the rails stops at the bed's edge).`);
  // (the walkway tops on worker threads in the desktop app; here otherwise)
  const sidewalks = includeRoads && includeSidewalks
    ? await buildSidewalkMeshesParallel(sidewalkWays.length ? [...groundWithRings, ...sidewalkWays] : groundWithRings, {
      zones: decalRoads.crosswalkZones || [],
      // building footprints at ground level: no slab into a wall
      buildings: (exportTerrainData.osmFeatures || [])
        .filter((f) => f.type === 'building' && f.geometry?.length > 2 && !isRaisedBuildingPart(f.tags))
        .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)))
        // (and each tunnel's tube and approach cutting: the paving does not know the tunnel's lane, its carriageway
        // being no ground road, and laid a curbed slab across the D 87A in its box's mouth)
        .concat(tunnelFootprints(tunnelList)),
      // (at-grade track beds: no raised slab across the rails. A footway over a level crossing and a street's
      // sidewalk at one were built as curbed slabs over the tracks, a car crashed into one (SPLATPLAYS, Perth,
      // 2026-11-24); the path stops at the bed's edge, the ground between runs flush. Not a track on a bridge or in a
      // tunnel, not a tram running in its street)
      railBeds: sidewalkRailBeds,
      // (and where a path crosses the line, its paving over the bed up to the rails)
      crossingPads: sidewalkCrossingPads,
      // traffic islands mapped as areas (area:highway=traffic_island): a median raised only beside them
      islands: (exportTerrainData.osmFeatures || [])
        .filter((f) => f.tags?.['area:highway'] === 'traffic_island' && f.geometry?.length > 2)
        .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0))),
      // driveways and parking aisles: the curb lowered where they cross
      driveways: (exportTerrainData.osmFeatures || [])
        .filter((f) => f.type === 'road' && f.tags?.highway === 'service' && f.geometry?.length > 1)
        .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0))),
      footways: sidewalkFootways(exportTerrainData.osmFeatures, (p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)),
      // ground mapped as something other than pavement (parks, grass,
      // gardens, water, sports grounds): no sidewalk laid over it from a curb
      openGround: (exportTerrainData.osmFeatures || [])
        .filter((f) => f.geometry?.length > 2 && isOpenGround(f.tags || {}))
        .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0))),
      // houses: the ground between one and the curb is its front lawn
      // (a small plain building=yes one too: most houses are mapped so)
      houses: (exportTerrainData.osmFeatures || [])
        .filter((f) => f.type === 'building' && f.geometry?.length > 2 && (HOUSE_BUILDINGS.has(f.tags?.building) || f.tags?.building === 'yes'))
        .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)))
        .filter((ring) => HOUSE_RING_MAX_M2 >= Math.abs(ring.reduce((a, p, i) => { const q = ring[(i + 1) % ring.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2)),
      // car parks: a bare curb opens along one right at the street
      parking: (exportTerrainData.osmFeatures || [])
        .filter((f) => f.tags?.amenity === 'parking' && f.geometry?.length > 2 && !['underground', 'multi-storey', 'rooftop'].includes(f.tags.parking))
        .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0))),
      // walls mapped as areas: a concrete deck across the top
      wallAreas: (exportTerrainData.osmFeatures || [])
        .filter((f) => f.type === 'barrier' && f.tags?.area === 'yes' && ['wall', 'city_wall', 'retaining_wall'].includes(f.tags.barrier) && f.geometry?.length > 3)
        .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0))),
      // walls a sidewalk runs along: the gap decked out to them
      walls: (exportTerrainData.osmFeatures || [])
        .filter((f) => ['retaining_wall', 'wall', 'city_wall'].includes(f.tags?.barrier) && f.geometry?.length > 1)
        .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0))),
      // mapped water: a wall with it behind is a seawall, decked out to from a promenade
      water: (exportTerrainData.osmFeatures || [])
        .filter((f) => (f.tags?.natural === 'water' || f.tags?.waterway === 'riverbank') && f.geometry?.length > 3)
        .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0))),
      // (the planned lakes' outlines: the paved model keeps off them)
      lakeRings: sidewalkLakeRings,
      // piers and footbridges: decks clear of the ground (and sidewalks on road bridges)
      decks: buildDeckPaths(exportTerrainData, squareSize),
      // (the sea floor that the water step lowers further on: no ground for a pier to follow)
      seaAt: sidewalkSeaPlan?.pixels ? (x, y) => sidewalkSeaPlan.under(x, y) : null,
      // (the sea's pixels as a mask: no paving over them; the paved tiles take it to their workers)
      seaMask: sidewalkSeaPlan?.pixels ? (() => { const mask = new Uint8Array(exportTerrainData.width * exportTerrainData.height); sidewalkSeaPlan.apply((idx) => { mask[idx] = 1; }); return { mask, width: exportTerrainData.width, height: exportTerrainData.height, worldSize: exportTerrainData.width * squareSize }; })() : null,
      // (a road bridge's own deck: its road's line, at the deck's height)
      // (its layer: a path mapped on another layer, a low crossing under it, is not on it)
      bridgeRoads: bridgeDecks.flatMap((d, di) => d.parts.filter((part) => part.xy?.length > 1).map((part, i) => ({
        owner: `deck_${di}_${i}`, half: part.half || 4, tags: Number.isFinite(part.layer) ? { layer: String(part.layer) } : {},
        nodes: part.xy.map(([x, y]) => [x, y, deckHeightAt(part, x, y)]),
      }))),
      seaZ: -(Number(exportTerrainData.minHeight) || 0) + (Number(seaLevelOffset) || 0),
      // the sidewalks away from the curb: raised over their decals
      walks: decalRoads.footpaths,
      // (the terrain left as it is: the paved slabs follow it away from the curb; and what is built overhead)
      pavedFollowGround: !shapeExtras,
      // (the rivers' channels, planned before: no paving across them, their beds are dug after the sidewalks)
      riverChannels: (riverPlan?.rivers || []).flatMap((r) => (r.nodes || []).slice(1).map((n, i) => ({ pts: [[r.nodes[i][0], r.nodes[i][1]], [n[0], n[1]]], half: Math.max(Number(r.nodes[i][3]) || 0, Number(n[3]) || 0) / 2 + 0.5 }))).filter((c) => c.half > 0.5),
      // (the map's own square: no paving tiles past its edge)
      mapBox: (() => { const h = (exportTerrainData.width * squareSize) / 2; return [-h, -h, h, h]; })(),
      overhead: (x, y, z0, z1) => underDeck(x, y, z0, z1),
      sidewalkLook,
      // (paving stones laid as the streets' decals lay them: red brick in the Americas)
      americas: getMarkingStyle(exportTerrainData.roadRules) === 'americas',
      groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
      // (the ground as surveyed, before beds were dug: where a footbridge's end lands)
      surveyAt: (x, y) => getTerrainHeightAtWorldXY(x, y, terrainData, squareSize),
    })
    : { meshes: [], runs: [], triangles: 0 };
  // (the grid points graded for a sidewalk's slab: later passes that raise the
  // ground leave them, or the slab ends up under it)
  // (the terrain squares graded under sidewalks: a flag a square, not a Set of their indices. A Set holds 16.7
  // million entries; a 16 km city at a metre a square has more graded squares than that, and the export ended
  // after 46 minutes with "Set maximum size exceeded")
  const sidewalkGroundIdx = (() => { const flags = new Uint8Array(exportTerrainData.width * exportTerrainData.height); return { add: (i) => { flags[i] = 1; }, has: (i) => flags[i] === 1 }; })();
  // (graded wherever there is paving: the paved model's tiles too; on street-side runs alone, an area whose sidewalks
  // are all mapped footways (Zion's canyon road) had its paving left ungraded, floating metres over the ground)
  if (sidewalks.paved?.tiles?.length > 0 && shapeExtras) {
    // the ground under the slabs (they hang at road height + the curb)
    const terrainGrid = {
      heightMap: exportTerrainData.heightMap, width: exportTerrainData.width, height: exportTerrainData.height,
      worldSize: exportTerrainData.width * squareSize, minHeight: Number(exportTerrainData.minHeight) || 0,
    };
    // (the paved model: graded from its own tiles, each its core)
    const graded = (() => {
      const idx = []; const z = []; let verges = 0;
      for (const t of sidewalks.paved.tiles) {
        const e = gradePaved(t.cells, t.g, terrainGrid, { heightAt: sidewalks.paved.heightAt, core: t.core, overhead: underDeck, verge: sidewalks.paved.vergeAt, keep: sidewalks.paved.padAt });
        for (let k = 0; k < e.idx.length; k++) { idx.push(e.idx[k]); z.push(e.z[k]); }
        verges += e.verges || 0;
      }
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Sidewalks: ground graded under the paving at ${idx.length} terrain pixel(s); ${verges} of them behind a bare curb raised toward its top (within ${VERGE_M} m, eased over ${VERGE_BLEND_M} m more; never lowered, never by more than ${VERGE_RAISE_MAX_M} m).`);
      return { pixels: idx.length, apply(set) { for (let k = 0; k < idx.length; k++) set(idx[k], z[k]); } };
    })();
    const hmSide = heightMapEditor(exportTerrainData);
    // (never inside a tunnel or under a gallery's roof: the ground there is the tunnel's. The paved model has no
    // tunnel roads in it, so a gallery's lanes read as open ground beside a lower walk: graded 4 m down under the
    // Axenstrasse's)
    const tunnelOwn = decalRoads.tunnels?.tube;
    graded.apply((idx, v) => { if (tunnelOwn?.has(idx)) return; hmSide.set(idx, v); sidewalkGroundIdx.add(idx); });
    lowerUnderWallDecks(sidewalks.wallDecks, {
      heightMap: exportTerrainData.heightMap, width: exportTerrainData.width, height: exportTerrainData.height,
      worldSize: exportTerrainData.width * squareSize, minHeight: Number(exportTerrainData.minHeight) || 0,
    }, (idx, v) => hmSide.set(idx, v));
    sidewalks.groundPixels = graded.pixels;
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Sidewalks: ${sidewalks.runs.length} curb runs, ${(sidewalks.medianRuns || []).length} median island runs (${sidewalks.medianRuns?.islands?.mapped ? `${sidewalks.medianRuns.islands.mapped} traffic island(s) mapped as areas: medians beside them raised only along them, ${sidewalks.medianRuns.islands.cuts} stretch(es) between paved across` : 'no traffic islands mapped as areas: medians from the gap between the carriageways'}; ${sidewalks.medianRuns?.seams || 0} slab station(s) tilted to meet the other half at one height in the middle), ${(sidewalks.pockets || []).length} paved pockets by seawalls, ${sidewalks.triangles} triangles in ${sidewalks.meshes.length} mesh(es).`);
  }

  beginStep('props', 'Placing street props (hydrants, bins, benches, utility poles, power lines) and traffic signals…');
  await yield_();
  // Street props (hydrants, bins, benches, utility poles + wires): mapped OSM
  // ones where they exist, the rest at real-world spacings along the roads.
  const mappedStreetProps = collectMappedStreetProps(exportTerrainData, squareSize);
  const streetProps = includeRoads
    ? placeStreetProps({
      carriageways: groundCarriageways,
      runs: sidewalks.runs,
      mapped: mappedStreetProps,
      heightAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
      townPoles: center.lat > 24 && center.lng > -170 && center.lng < -50,
      countryPoles: roadsidePolesRegion(center.lat, center.lng),
      isBlocked: underDeck,
      lat: center.lat, lon: center.lng,
      maxPoles: exportState.caps.poles,
    })
    : { hydrants: [], bins: [], benches: [], poles: [], wires: [] };
  // (for the report: whether pole lines were added along country roads here)
  streetProps.countryPoles = includeRoads && roadsidePolesRegion(center.lat, center.lng);
  // What to build: the ones switched off (placed along the streets as well as mapped)
  if (!built('hydrants')) streetProps.hydrants = [];
  if (!built('bins')) streetProps.bins = [];
  if (!built('benches')) streetProps.benches = [];
  if (!built('poles')) { streetProps.poles = []; streetProps.wires = []; }
  if (!built('lamps')) for (const pole of streetProps.poles) pole.lamp = false;
  // A wire passing just under (or through) a deck is left out.
  streetProps.wires = streetProps.wires.filter((w) => !w.some(([x, y, z]) => underDeck(x, y, z - 1.5, z + 1.5)));
  const powerWireDaes = generatePowerWireDAEs(streetProps.wires);
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Street props: ${streetProps.hydrants.length} hydrants, ${streetProps.bins.length} bins, ${streetProps.benches.length} benches, ${streetProps.poles.length} poles, ${streetProps.wires.length} wires in ${powerWireDaes.length} tile(s).`);

  let { signalData, controllerDefinitions: signalControllerDefinitions, props: signalProps = [] } =
    buildBeamNGSignalExportBundle(exportTerrainData, squareSize);

  // Speed bumps, humps, tables and cushions from OSM traffic_calming, all
  // stock assets (services/trafficCalming.js), with chevron paint and a
  // warning sign ahead of humps and tables.
  const calming = includeRoads
    ? placeTrafficCalming({
      features: exportTerrainData.osmFeatures || [],
      carriageways: groundCarriageways,
      toWorld: (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0),
      heightAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
      isBlocked: (() => {
        const index = buildCarriagewayIndex(groundCarriageways);
        return (x, y) => isOnOtherCarriageway(index, x, y, 0.5, () => false) || onRailBed(x, y) || underDeck(x, y, getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize), 4);
      })(),
      style: getMarkingStyle(exportTerrainData.roadRules),
      leftHandTraffic: !!exportTerrainData.roadRules?.leftHandTraffic,
    })
    : { statics: [], chevrons: [], signs: [], counts: {}, skipped: {} };
  // carports: Italy's carport model tiled over each carport footprint
  const carportObjects = planCarports(exportTerrainData.osmFeatures || [], (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0))
    .map((t, i) => ({
      __parent: 'carports',
      class: 'TSStatic',
      name: `carport_${i + 1}`,
      persistentId: generatePersistentId(),
      position: [roundTo(t.x, 3), roundTo(t.y, 3), roundTo(getTerrainHeightAtWorldXY(t.x, t.y, exportTerrainData, squareSize), 3)],
      rotationMatrix: rotationMatrixFromYaw(t.yaw),
      scale: t.scale.map((v) => roundTo(v, 4)),
      shapeName: CARPORT_SHAPE.shapeFile,
      collisionType: 'Collision Mesh',
      useInstanceRenderData: true,
    }));
  if (carportObjects.length) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Carports: ${carportObjects.length} carport module(s).`);
  const trafficCalmingObjects = calming.statics.map((item, i) => ({
    __parent: 'traffic_calming',
    class: 'TSStatic',
    name: `calming_${item.kind}_${i}`,
    persistentId: generatePersistentId(),
    position: item.position.map((v) => roundTo(v, 3)),
    rotationMatrix: rotationMatrixFromYaw(item.yaw),
    ...(item.scale ? { scale: item.scale.map((v) => roundTo(v, 4)) } : {}),
    shapeName: item.shape,
    collisionType: 'Collision Mesh',
    useInstanceRenderData: true,
  }));
  if (calming.chevrons.length > 0 && decalRoads.length > 0) {
    // the chevrons paint onto the humps (overObjects), above the road
    const markings = calming.chevrons.map((c, i) => {
      const decal = makeRoadDecal(c.nodes, `Chevrons_${i}`, 'traffic_calming_markings', {
        material: 'road_chevrons', renderPriority: 1, breakAngle: 1, textureLength: c.textureLength,
        startEndFade: [0, 0],
      });
      if (decal) decal.overObjects = true;
      return decal;
    }).filter(Boolean);
    if (markings.length) {
      decalRoads.push({ class: 'SimGroup', name: 'traffic_calming_markings', persistentId: generatePersistentId(), __parent: 'Decal_Roads', __items: markings });
    }
  }
  // Curve warnings and chevrons from the road geometry (services/curveWarningSigns.js).
  // (signs switched off in What to build: none)
  const curveWarnings = includeRoads && built('signs')
    ? placeCurveWarnings({
      carriageways: groundCarriageways,
      heightAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
      isBlocked: (() => {
        const index = buildCarriagewayIndex(groundCarriageways);
        return (x, y) => isOnOtherCarriageway(index, x, y, 0.5, () => false) || onRailBed(x, y) || underDeck(x, y, getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize), 4);
      })(),
      style: getMarkingStyle(exportTerrainData.roadRules),
      leftHandTraffic: !!exportTerrainData.roadRules?.leftHandTraffic,
    })
    : { props: [], counts: {} };
  if (curveWarnings.props.length) {
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Curve warnings: ${curveWarnings.props.length} signs (${JSON.stringify(curveWarnings.counts)}).`);
  }
  const calmingTotal = Object.values(calming.counts).reduce((n, v) => n + v, 0);
  if (calmingTotal > 0 || calming.skipped.offRoad) {
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Traffic calming: ${JSON.stringify(calming.counts)} placed (${trafficCalmingObjects.length} objects, ${calming.chevrons.length} chevron decals, ${calming.signs.length} warning signs); skipped ${JSON.stringify(calming.skipped)}.`);
  }

  // Traffic needs a road graph; the engine builds it from drivable DecalRoads.
  const supportsTraffic = decalRoads.length > 0;

  // ── Sequential pipeline — one heavy operation at a time ────────────────────
  // Running everything in parallel (Promise.all) keeps multiple large buffers
  // alive simultaneously. Sequencing lets each blob be GC-eligible before the
  // next one is allocated, which is critical for 4096+ terrain grids.

  await yield_();
  // (the texture by the name the export panel gives it)
  const baseTextureName = { osm: 'OSM', game: 'Game', hybrid: 'satellite hybrid', satellite: 'satellite', painted: 'touched-up', none: 'plain' }[baseTexture] || baseTexture;
  beginStep('texture', `Generating the ${baseTextureName} base texture for the ${size}×${size} terrain…`);
  await yield_();
  // The base texture may be finer than the grid (2× up to 4096 grids, as
  // west_coast_usa: 2048 grid, 4096 base). Use that size only when the chosen
  // texture carries the detail; the OSM texture and older 1× textures stay at
  // the grid size. *BaseTexSize spans stay in grid squares either way.
  let texBlob = await getTerrainTextureBlob(exportTerrainData, baseTexture);
  report(`Fitting the base texture to the ${size}×${size} grid${texBlob ? ` (${formatBytes(texBlob.size)} source)` : ''}…`, 0.75);
  const fittedTexture = await fitBaseTexture(texBlob, size, {
    allowFiner: baseTexture !== 'none' && baseTexture !== 'osm' && baseTexture !== 'game',
  });
  texBlob = fittedTexture.blob;
  const terrainBaseTexSize = fittedTexture.size;
  // (a shaped level: outside its footprint the texture, which is the minimap's picture too, is painted out)
  if (footprint?.rows && texBlob) {
    try {
      const masked = await paintTextureOutsideShape(texBlob, terrainBaseTexSize, footprint.rows, footprint.size);
      if (masked?.blob) { texBlob = masked.blob; console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Shape: the base texture (and with it the minimap) painted out outside the footprint, ${formatNumber((100 * masked.painted) / (terrainBaseTexSize * terrainBaseTexSize), 1)}% of it.`); }
      else console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Shape: the base texture left as it is outside the footprint (${terrainBaseTexSize > SHAPE_MASK_MAX_PX ? `at ${terrainBaseTexSize} px it is too big to redraw` : 'nothing lies outside it, or this canvas cannot draw'}).`);
    } catch (e) { console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Shape: the base texture could not be painted out outside the footprint: ${e?.message || e}`); }
  }

  // Legacy image-based inference is no longer generated and now falls back to OSM.
  const imageCanvas = null;
  const effectivePbrSource = (pbrSource === 'image' && !imageCanvas) ? 'osm' : pbrSource;

  // Satellite-based textures show where unmapped ground is vegetated.
  // (the game map paints the ground it classified: its greens are the grass)
  const vegetationMask = effectivePbrSource === 'osm' && ['hybrid', 'satellite', 'painted', 'game'].includes(baseTexture)
    ? await buildVegetationMask(texBlob)
    : null;

  // the satellite classified (the game texture's classes): green residential
  // yards for the Lawn paint here, tree crowns for the canopy trees later
  if (!exportTerrainData.groundClasses && exportTerrainData.satelliteTextureUrl && (includeTrees || effectivePbrSource === 'osm')) {
    try {
      exportTerrainData.groundClasses = await satelliteGroundClasses(exportTerrainData);
    } catch (e) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Satellite ground classes unavailable:`, e?.message || e);
    }
  }

  // parking spaces (city.sites.json) now: the terrain paints their bays
  const parkingSpots = buildParkingSpots(exportTerrainData, squareSize, decalRoads.carriageways || [], {
    crosswalkZones: decalRoads.crosswalkZones || [],
    leftHandTraffic: !!exportTerrainData.roadRules?.leftHandTraffic,
  });
  keepOutOfBackground(parkingSpots);
  // multi-storey car parks (beamngBuildings.js): a spot per bay on every
  // deck (their lines are painted in the mesh) and ceiling lights
  const garage = includeBuildings
    ? garageExtras(exportTerrainData.osmFeatures || [], (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0))
    : { spots: [], lights: [] };
  for (const g of garage.spots) {
    const spot = {
      name: `garage_parking_${parkingSpots.length + 1}`,
      pos: [roundTo(g.x, 3), roundTo(g.y, 3), roundTo(g.z, 3)],
      rot: [0, 0, roundTo(Math.sin(g.yaw / 2), 6), roundTo(Math.cos(g.yaw / 2), 6)],
      scl: [g.w, g.l, 3],
      color: [1, 1, 1],
      customFields: { names: {}, tags: {}, types: {}, values: {} },
      isMultiSpot: false,
      oldId: 100000 + parkingSpots.length,
    };
    Object.defineProperty(spot, 'unmarked', { value: true });
    parkingSpots.push(spot);
  }
  const garageLightObjects = garage.lights.map((l, i) => ({
    ...GARAGE_LIGHT_TEMPLATE,
    __parent: 'garage_lights',
    name: `garage_light_${i + 1}`,
    persistentId: generatePersistentId(),
    position: [roundTo(l.x, 3), roundTo(l.y, 3), roundTo(l.z, 3)],
  }));
  if (garage.spots.length) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Garages: ${garage.spots.length} deck spaces, ${garageLightObjects.length} ceiling lights.`);
  // (and the trees keep out of them)
  exportTerrainData.parkingBayRings = parkingSpots.filter((sp) => sp.ground).map((sp) => sp.ground.corners);

  // Tunnel roads in the open air, for the material painter (which leaves
  // tunnel ways out): each bore's line outside its portals, and the tunnel
  // ways left on the ground.
  {
    const tun = decalRoads.tunnels || {};
    const runs = [];
    for (const t of tun.tunnels || []) {
      const highway = t.osm?.[0]?.highway || 'unclassified';
      const halfM = Math.max(0, (t.W || 0) - 1);
      for (const [a, b] of [[0, t.iS], [t.iN, t.line.length - 1]]) {
        if (b - a >= 1) runs.push({ highway, halfM, pts: t.line.slice(a, b + 1).map((p) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]) });
      }
    }
    const groundIds = [...new Set((tun.skipped || []).flatMap((sk) => (Array.isArray(sk.osm) ? sk.osm : [sk.osm])).map((o) => o?.id).filter((id) => id != null))];
    exportTerrainData.openTunnelRoads = { runs, groundIds };
  }

  beginStep('materials', effectivePbrSource !== 'none'
    ? `Painting terrain materials from OSM land use (${size}×${size} layer map)…`
    : 'Writing the default terrain material…');
  // (kept in the step cache by everything it reads: the shaped terrain, the
  // level's name and look, the base texture's vegetation, the parking bays)
  const stepCode = options.stepCodeVersion || STEP_CODE_BUILD;
  const materialBays = parkingSpots.filter((sp) => sp.ground && !sp.ground.inLot).map((sp) => sp.ground);
  const materialsKey = effectivePbrSource !== 'none' && stepCode
    ? stepHash('materials', STEP_CACHE_VERSION, stepCode, terrainFingerprint(exportTerrainData), worldSize, levelName, jsonOf(biome), terrainBaseTexSize,
      effectivePbrSource, ArrayBuffer.isView(vegetationMask) ? vegetationMask : (vegetationMask?.data || vegetationMask?.mask || jsonOf(vegetationMask ?? null)), jsonOf(materialBays), jsonOf(exportTerrainData.openTunnelRoads))
    : null;
  const { value: pbrResult, reused: materialsReused } = effectivePbrSource !== 'none'
    ? await cachedStep(options.stepCache || null, materialsKey, () => buildTerrainMaterials(exportTerrainData, worldSize, levelName, biome, terrainBaseTexSize, {
        pbrSource: effectivePbrSource,
        imageCanvas,
        vegetationMask,
        groundClasses: exportTerrainData.groundClasses,
        parkingBays: materialBays,
      }))
    : { value: null, reused: false };
  if (materialsReused) { reusedSteps.push('materials'); console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Terrain materials reused from the last export (step cache).`); }

  // Standing water planned before the terrain is written: lakes whose
  // ground the elevation data records at the water's surface get a bed
  // (the water showed nowhere over it), and the water blocks use this plan
  let lakePlan = null;
  // (the sea floor the water step lowered under the sea: sea, not a cut below it)
  let seaFloor = null;
  if (includeWater) {
    try {
      // (the paving built: the sea floor and the lake beds leave the ground under it, as under the roads; a harbour path
      // on a tile of its own floated 2 m over the dock dug under it)
      const pavedGround = sidewalks?.paved?.pavedAt || (() => false);
      lakePlan = planLakes({
        features: exportTerrainData.osmFeatures || [],
        toWorld: (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0),
        heightAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
        // (lakes at or under the sea plane: the sea covers them)
        seaZ: -(Number(exportTerrainData.minHeight) || 0) + (Number(seaLevelOffset) || 0),
      });
      // (a test hook, as __MAPNG_STRUCT_DEBUG: the planned lakes)
      if (typeof globalThis.__MAPNG_LAKE_DEBUG === 'function') globalThis.__MAPNG_LAKE_DEBUG(lakePlan);
      // (no bed within LAKE_KEEP_M of a ground road's edge: its sidewalk and
      // quay stay on their ground)
      // (a deck's road no quay: the bed runs on under the bridge)
      const quayIndex = buildCarriagewayIndex(riverRoads().map((r) => ({ nodes: r.points, half: (r.half || 3) + LAKE_KEEP_M })));
      // (terrain shaping off: only the survey's flat water surface cut a
      // little under the water, as the sea floor below is: a measuring
      // artifact, not shaping; water and ground at one height flickered)
      const beds = carveLakeBeds(lakePlan.lakes, {
        heightMap: exportTerrainData.heightMap, width: exportTerrainData.width, height: exportTerrainData.height,
        worldSize: exportTerrainData.width * squareSize, minHeight: Number(exportTerrainData.minHeight) || 0,
      }, {
        // (and the ground under the paving: built over it, the bed dug under it left the slab floating)
        keep: (x, y) => isOnOtherCarriageway(quayIndex, x, y, 0, () => false) || pavedGround(x, y),
        // (reservoirs: deepest against their dam)
        dams: (exportTerrainData.osmFeatures || [])
          .filter((f) => (f.tags?.waterway === 'dam' || f.tags?.man_made === 'dam') && f.geometry?.length > 1)
          .map((f) => ({ line: f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)), height: f.tags.height ?? null })),
        shallow: !shapeExtras,
      });
      const hmLake = heightMapEditor(exportTerrainData);
      beds.apply((idx, v) => hmLake.set(idx, v));
      lakePlan.stats.bedPixels = beds.pixels;
      lakePlan.stats.lakeDepths = (beds.lakes || []).slice().sort((p, q) => q.depth - p.depth);
      if (beds.lakes?.length) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Lake beds: ${beds.lakes.map((lk) => `${lk.name || 'lake'} ${lk.depth.toFixed(1)} m (${lk.source})`).slice(0, 8).join(', ')}.`);
      for (const lk of beds.lakes || []) {
        console.log(`${BEAMNG_EXPORT_SERVICE_LOG}   ${lk.name || 'lake'}: water level ${Number(lk.level).toFixed(2)} m${lk.river ? ', river area' : ''}${lk.loose ? ', surface not flat (cut by height over the level)' : ''}; `
          + `${lk.wetCells} of ${lk.cells} cell(s) water on a ${Number(lk.cell).toFixed(1)} m grid, ${lk.flawCells} of them dry ground taken for water`
          + `${lk.sheets?.length ? `; second water level(s) at ${lk.sheets.map((z) => z.toFixed(2)).join(', ')} m` : ''}; bed ${lk.depth.toFixed(1)} m deep.`);
      }
      // the sea floor under the sea plane where the survey recorded the
      // water's surface (any terrain choice: a measuring artifact, not shaping)
      const seabed = lowerSeabed({
        heightMap: exportTerrainData.heightMap, width: exportTerrainData.width, height: exportTerrainData.height,
        minHeight: Number(exportTerrainData.minHeight) || 0, worldSize: exportTerrainData.width * squareSize,
      }, exportTerrainData.landCover, -(Number(exportTerrainData.minHeight) || 0) + (Number(seaLevelOffset) || 0), { coarse: !!terrainData?.coarseElevation, coast: coastLinesOf(exportTerrainData, squareSize), piers: pierAreasOf(exportTerrainData, squareSize), keep: (x, y) => isOnOtherCarriageway(quayIndex, x, y, 0, () => false) || pavedGround(x, y) });
      seabed.apply((idx, v) => hmLake.set(idx, v));
      if (seabed.pixels) seaFloor = seabed;
      lakePlan.stats.seabedPixels = seabed.pixels;
      lakePlan.stats.seabedCoarse = !!terrainData?.coarseElevation;
      lakePlan.stats.pierAreaPixels = seabed.pierPixels || 0;
    } catch (err) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Lake beds skipped: ${err?.message || err}`);
      lakePlan = null;
    }
  }

  // Tunnel mouths: the lanes in front of a low box's face no higher than the
  // road going in, whatever was graded over them since
  if (decalRoads.tunnels?.mouth?.size) {
    const hmMouth = heightMapEditor(exportTerrainData);
    let capped = 0;
    for (const [idx, cap] of decalRoads.tunnels.mouth) if (hmMouth.at(idx) > cap + 0.02) { hmMouth.set(idx, cap); capped++; }
    if (capped) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Tunnel mouths: ${capped} grid point(s) brought back down to the road.`);
  }
  // ...and the ground standing in a low box's mouth opened again on the
  // terrain as it is now: the holes were found before the roads' ground was
  // composed, which ran a ramp from the road up to the lid through the first
  // metres of the box (0.3 to 0.9 m of ground across the lane 4 to 8 m in:
  // Tignes, Val Claret and Lavachet)
  {
    const lowBoxes = (decalRoads.tunnels?.tunnels || []).filter((t) => t.gradedCover);
    if (lowBoxes.length) {
      const W = exportTerrainData.width; const Hh = exportTerrainData.height; const hmap = exportTerrainData.heightMap;
      const mh0 = Number(exportTerrainData.minHeight) || 0;
      const holes = new Set(decalRoads.tunnels.holes || []);
      let opened = 0;
      // (past the mouth, ground a hand's width under the ceiling is the lid's:
      // raised onto the roof, not opened: beamngTunnels.js lowBoxSquareAt)
      const raises = new Map();
      const raiseTo = (i, z) => { if (!(raises.get(i) >= z)) raises.set(i, z); };
      for (const t of lowBoxes) {
        const [x0, y0, x1, y1] = tunnelReach(t);
        const c0 = Math.max(0, Math.floor(x0 / squareSize + W / 2) - 1); const c1 = Math.min(W - 2, Math.ceil(x1 / squareSize + W / 2) + 1);
        const r0 = Math.max(1, Math.floor(Hh / 2 - y1 / squareSize) - 1); const r1 = Math.min(Hh - 1, Math.ceil(Hh / 2 - y0 / squareSize) + 1);
        for (let r = r0; r <= r1; r++) {
          for (let c = c0; c <= c1; c++) {
            const idx = (Hh - 1 - r) * W + c;
            if (holes.has(idx)) continue;
            const x = (c + 0.5 - W / 2) * squareSize; const y = (Hh / 2 - r - 0.5) * squareSize;
            const corners = [hmap[r * W + c], hmap[r * W + c + 1], hmap[(r - 1) * W + c], hmap[(r - 1) * W + c + 1]];
            const what = lowBoxSquareAt(t, x, y, Math.min(...corners) - mh0);
            // (a square with a sidewalk's graded ground at a corner cannot be
            // raised without burying the slab: opened, as before the lid rule)
            const cornerIdx = [r * W + c, r * W + c + 1, (r - 1) * W + c, (r - 1) * W + c + 1];
            const underSidewalk = what?.raise != null && cornerIdx.some((i) => sidewalkGroundIdx.has(i));
            if (what === 'open' || underSidewalk) { holes.add(idx); opened++; t.holes = (t.holes || 0) + 1; }
            else if (what?.raise != null) { const z = what.raise + mh0; raiseTo(r * W + c, z); raiseTo(r * W + c + 1, z); raiseTo((r - 1) * W + c, z); raiseTo((r - 1) * W + c + 1, z); }
          }
        }
      }
      if (raises.size) {
        const hmLid = heightMapEditor(exportTerrainData);
        let raised = 0;
        // (never over a sidewalk's graded ground: a street running along a low
        // box, lower than its roof, had 50 m of sidewalk under up to 1.3 m of
        // ground at Val d'Isère. The squares there stay as they were.)
        for (const [i, z] of raises) if (!sidewalkGroundIdx.has(i) && hmLid.at(i) < z) { hmLid.set(i, z); raised++; }
        if (raised) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Tunnel lids: ${raised} grid point(s) just under a low box's ceiling raised onto its roof.`);
      }
      if (opened) {
        decalRoads.tunnels.holes = [...holes];
        console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Tunnel mouths: ${opened} more square(s) opened inside the low boxes' faces.`);
      }
    }
  }

  // Sports fields graded (terrain shaping on): the ground under each field to
  // its best-fit plane, blended back over FIELD_BLEND_M round it, the roads'
  // ground left (a field on a raw survey's undulations, or a survey older
  // than the field: the turf rolled over the bumps); off, the fields drape
  // on the ground as it is
  if (includeBuildings && shapeExtras) try {
    const feats = exportTerrainData.osmFeatures || [];
    const project = (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0);
    const pitches = planPitches(feats, project, { groundAt: terrainGroundAt(exportTerrainData, squareSize) });
    const graded = gradePitchGround(exportTerrainData, squareSize, pitches);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Sports fields: ${graded.fields} graded flat (${graded.pixels} px).`);
  } catch (err) {
    console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Field grading skipped: ${err?.message || err}`);
  }

  // Drag strips graded smooth: always, the shaping switches notwithstanding
  // (a laser-graded strip; the survey's centimetres of noise under one)
  let dragGrade = null;
  try {
    dragGrade = gradeDragStrips(exportTerrainData, squareSize, groundCarriageways.filter((cw) => cw.highway === 'raceway'));
    if (dragGrade.strips) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Drag strips: ${dragGrade.strips} graded smooth (${dragGrade.pixels} px; bumps ${(dragGrade.before * 100).toFixed(1)} -> ${(dragGrade.after * 100).toFixed(1)} cm rms).`);
  } catch (err) {
    console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Drag strip grading skipped: ${err?.message || err}`);
  }

  // The seams of the export's own terrain edits relaxed (services/terrainSeams.js): the jagged edges where the sea
  // floor, a lake bed, a road's cut or fill or a field meets the surveyed ground, smoothed as the World Editor's "Really
  // smooth" brush does, on the seams only. Held, never moved: roads and their margin (on 2 m lidar or finer the survey's
  // road is near perfect: the user's rule, 2026-11-20; kept on every survey), the ground graded under the paving, a
  // tunnel's own ground and mouths, ground under a deck.
  if (exportTerrainData.heightMap !== sourceHeightMap) try {
    const W = exportTerrainData.width; const H = exportTerrainData.height; const sq = squareSize;
    const onRoadHeld = groundWithRings.length ? buildClearanceIndex(groundWithRings.map((cw) => ({ points: cw.nodes, half: cw.half }))) : null;
    const tube = decalRoads.tunnels?.tube; const holes = decalRoads.tunnels?.holes ? new Set(decalRoads.tunnels.holes) : null;
    const held = (idx) => {
      if (sidewalkGroundIdx.has(idx) || tube?.has(idx) || holes?.has(idx)) return true;
      const r = (idx / W) | 0; const c = idx - r * W;
      const x = (c - W / 2) * sq; const y = (H - 1 - r - H / 2) * sq;
      return !!(onRoadHeld && onRoadHeld(x, y, SEAM_ROAD_MARGIN_M)) || underDeck(x, y, -1e4, 1e4, 0.5);
    };
    // (written straight into the export's heightmap: it differs from the source, so it is the export's own copy)
    // (the sea floor smoothed at any depth: lowered water, not a structure's ground. Held as deep, the sides of a beach's
    // groynes stayed stepped where the floor beside them goes 2 m down: kingst)
    const sm = relaxSeams({ heightMap: exportTerrainData.heightMap, source: sourceHeightMap, width: W, height: H, held, deepOk: (i) => !!seaFloor?.has(i) });
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Terrain seams: ${sm.seam} point(s) where the export's edits meet the surveyed ground, ${sm.band} in the band, `
      + `${sm.held} held (roads, paving, tunnels, under decks), ${sm.deep} in edits deeper than 1.5 m left as built; ${sm.moved} smoothed, up to ${sm.maxChange.toFixed(2)} m (mean ${(sm.meanChange * 100).toFixed(1)} cm), `
      + `${sm.big} by over 1 m${sm.maxAt >= 0 ? `; the most at (${(((sm.maxAt % W) - W / 2) * sq).toFixed(0)}, ${((H - 1 - ((sm.maxAt / W) | 0) - H / 2) * sq).toFixed(0)})` : ''}.`);
  } catch (err) {
    console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Terrain seams skipped: ${err?.message || err}`);
  }

  beginStep('ter', `Writing the terrain binary (terrain.ter, ${size}×${size} heights + material layers)…`);
  await yield_();
  // Tunnel portals: their terrain squares open (layer 255, Terrain-Files.md
  // "Empty terrain / holes").
  let terLayerMap = pbrResult?.layerMap ?? null;
  // Under a gallery the road is on the ground (the painter leaves tunnel
  // roads out, as under a hill): asphalt there, not grass growing through it
  const asphaltLayer = (pbrResult?.materialNames || []).indexOf('asphalt');
  if (terLayerMap && asphaltLayer >= 0) {
    const n = exportTerrainData.width;
    for (const t of (decalRoads.tunnels?.tunnels || []).filter((q) => q.kind === 'gallery')) {
      // (every half square along the line, not only at its stations: 2 m
      // apart, they left every other row of a 1 m grid as grass, growing
      // in stripes across the road)
      const along = [];
      for (let i = 0; i + 1 < t.line.length; i++) {
        const a = t.line[i]; const b = t.line[i + 1];
        const steps = Math.max(1, Math.ceil(fastHypot(b.x - a.x, b.y - a.y) / (squareSize / 2)));
        for (let k = 0; k < steps; k++) along.push({ x: a.x + ((b.x - a.x) * k) / steps, y: a.y + ((b.y - a.y) * k) / steps, tx: a.tx, ty: a.ty });
      }
      along.push(t.line[t.line.length - 1]);
      for (const p of along) {
        for (let d = -t.W; d <= t.W; d += squareSize / 2) {
          const [x, y] = [p.x + d * p.ty, p.y - d * p.tx];
          const c = Math.round(x / squareSize + n / 2); const r = Math.round(y / squareSize + n / 2);
          if (c >= 0 && c < n && r >= 0 && r < n) terLayerMap[r * n + c] = asphaltLayer;
        }
        // the bank up to the roof on the uphill side: rock, no grass growing up through the roof
        const rockLayer = (pbrResult?.materialNames || []).indexOf('ROCK');
        if (rockLayer >= 0) {
          for (let d = t.W + squareSize / 2; d <= galleryRoofHalf(t); d += squareSize / 2) {
            const u = d * t.uphill;
            const [x, y] = [p.x + u * p.ty, p.y - u * p.tx];
            const c = Math.round(x / squareSize + n / 2); const r = Math.round(y / squareSize + n / 2);
            if (c >= 0 && c < n && r >= 0 && r < n) terLayerMap[r * n + c] = rockLayer;
          }
        }
      }
    }
  }
  // Under every paved road on the ground, asphalt to its drawn edge: ground
  // cover grows by terrain layer, not by what is drawn over it, and the
  // painter's road strips (from OSM) need not match the drawn carriageway
  // (parking lanes, solver widths): grass grew through the road's edges
  if (terLayerMap && asphaltLayer >= 0) {
    const n = exportTerrainData.width;
    const UNPAVED = new Set(['unpaved', 'gravel', 'fine_gravel', 'dirt', 'earth', 'ground', 'grass', 'sand', 'mud', 'compacted', 'pebblestone', 'woodchips']);
    let painted = 0;
    for (const cw of groundWithRings) {
      if (UNPAVED.has(String(cw.tags?.surface || '').toLowerCase()) || cw.highway === 'track' || cw.highway === 'path') continue;
      const nodes = cw.nodes || []; const reach = (cw.half || 3) + ROAD_LAYER_MARGIN_M;
      for (let i = 0; i + 1 < nodes.length; i++) {
        const [ax, ay] = nodes[i]; const [bx, by] = nodes[i + 1];
        const L = fastHypot(bx - ax, by - ay);
        if (L < 1e-6) continue;
        const ux = (bx - ax) / L; const uy = (by - ay) / L;
        for (let s = 0; s <= L; s += squareSize / 2) {
          for (let d = -reach; d <= reach; d += squareSize / 2) {
            const x = ax + ux * s - uy * d; const y = ay + uy * s + ux * d;
            const c = Math.round(x / squareSize + n / 2); const r = Math.round(y / squareSize + n / 2);
            if (c >= 0 && c < n && r >= 0 && r < n && terLayerMap[r * n + c] !== asphaltLayer) { terLayerMap[r * n + c] = asphaltLayer; painted++; }
          }
        }
      }
    }
    if (pbrResult) pbrResult.roadLayerPixels = painted;
  }
  const tunnelHoles = decalRoads.tunnels?.holes || [];
  if (tunnelHoles.length > 0) {
    if (!terLayerMap) terLayerMap = new Uint8Array(exportTerrainData.width * exportTerrainData.height);
    // a square opens by its south-west sample; its other corners keep their
    // material, and ground cover grew from them into the opening (a gallery
    // window full of floating grass): rock there, which grows none
    const names = pbrResult?.materialNames || [];
    const bare = [names.indexOf('ROCK'), names.indexOf('asphalt')].find((i) => i >= 0);
    const n = exportTerrainData.width;
    const isHole = new Set(tunnelHoles);
    if (bare !== undefined) {
      for (const k of tunnelHoles) {
        for (const j of [k + 1, k + n, k + n + 1, k - 1, k - n, k - n - 1, k - n + 1, k + n - 1]) {
          if (j >= 0 && j < terLayerMap.length && !isHole.has(j)) terLayerMap[j] = bare;
        }
      }
    }
    for (const k of tunnelHoles) if (k >= 0 && k < terLayerMap.length) terLayerMap[k] = 255;
  }
  // Swimming pools: their terrain squares opened (the pool's walls and floor
  // are the building tiles' mesh, its deck covers the opening's edge); a bare
  // layer under the decks, fountain basins and splash pads (ground cover grew
  // up through them)
  // (the pools and fountains are the building tiles' meshes: none without them)
  if (includeBuildings) try {
    const feats = exportTerrainData.osmFeatures || [];
    const project = (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0);
    const { holes: poolHoles, paved } = poolFootprints(planPools(feats, project, { squareSize, groundAt: terrainGroundAt(exportTerrainData, squareSize) }));
    paved.push(...fountainFootprints(planFountains(feats, project)));
    paved.push(...pitchFootprints(planPitches(feats, project, { groundAt: terrainGroundAt(exportTerrainData, squareSize) })));
    if (poolHoles.length || paved.length) {
      if (!terLayerMap) terLayerMap = new Uint8Array(exportTerrainData.width * exportTerrainData.height);
      // the terrain's own grid: sample (i, j), counted from the south-west
      // corner, at ((i - W/2), (j - W/2)) squares (the TerrainBlock sits at
      // minus half its extent); its layer index j * W + i; a hole flag on it
      // opens the square to its north-east (Terrain-Files.md). (A grid of
      // (W - 1) spans, the heightmap's, drifted a square across the map:
      // ground left along the pools' walls, an opening past a deck.)
      const W = exportTerrainData.width; const H = exportTerrainData.height; const sq = squareSize;
      const at = (i, j) => [(i - W / 2) * sq, (j - H / 2) * sq];
      const box = (ring) => {
        let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
        for (const [x, y] of ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
        return [Math.max(0, Math.floor(x0 / sq + W / 2) - 1), Math.max(0, Math.floor(y0 / sq + H / 2) - 1),
          Math.min(W - 2, Math.ceil(x1 / sq + W / 2) + 1), Math.min(H - 2, Math.ceil(y1 / sq + H / 2) + 1)];
      };
      const names = pbrResult?.materialNames || [];
      const bare = [names.indexOf('asphalt'), names.indexOf('ROCK')].find((i) => i >= 0);
      let barePixels = 0;
      if (bare !== undefined) {
        for (const ring of paved) {
          const [i0, j0, i1, j1] = box(ring);
          for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
            const k = j * W + i;
            if (terLayerMap[k] !== 255 && inRingXY(...at(i, j), ring)) { terLayerMap[k] = bare; barePixels++; }
          }
        }
      }
      // a square opens when it touches the pool (services/pools.js
      // squareOpens), then one square more all round, all under the deck
      let opened = 0;
      const corners = (i, j) => [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
      for (const hole of poolHoles) {
        const [i0, j0, i1, j1] = box(hole.open);
        const open = new Set();
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (squareOpens(corners(i, j), hole)) open.add(j * W + i);
        const grown = new Set(open);
        for (const k of open) {
          const j = Math.floor(k / W); const i = k % W;
          for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
            const ii = i + di; const jj = j + dj;
            if (ii < 0 || ii >= W - 1 || jj < 0 || jj >= H - 1 || grown.has(jj * W + ii)) continue;
            if (corners(ii, jj).every(([x, y]) => inRingXY(x, y, hole.cover))) grown.add(jj * W + ii);
          }
        }
        for (const k of grown) { terLayerMap[k] = 255; opened++; }
      }
      if (pbrResult) { pbrResult.poolHoleSquares = opened; pbrResult.pavedBarePixels = barePixels; }
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Pools: ${poolHoles.length} sunk (${opened} terrain squares opened); ${barePixels} px bare under decks / basins.`);
    }
  } catch (err) {
    console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Pool holes skipped: ${err?.message || err}`);
  }
  // The terrain's range after grading: tunnel trenches and roads sunk under
  // bridges reach below the source's lowest point on flat ground (Deck Park:
  // a 7 m trench, the whole city within 3 m), a portal's backfill over its
  // highest. Encoded from the old minimum they clamped to its floor; the
  // block moves down instead, everything else keeping its height.
  let gradedMin = Infinity; let gradedMax = -Infinity;
  for (const v of exportTerrainData.heightMap) { if (v < gradedMin) gradedMin = v; if (v > gradedMax) gradedMax = v; }
  const terrainBase = Math.min(exportTerrainData.minHeight, gradedMin);
  const terrainTop = Math.max(exportTerrainData.maxHeight, gradedMax);
  const terrainBlockZ = roundTo(terrainBase - exportTerrainData.minHeight, 3);
  const terrainBlockMaxHeight = Math.max(1, Math.ceil(terrainTop - terrainBase));
  const terData = { ...exportTerrainData, minHeight: terrainBase, maxHeight: terrainTop };
  // (the ground as models: terrain.ter is the small flat anchor terrain, GROUND_ANCHOR_SIZE a side, the first terrain
  // material over all of it)
  const anchorTer = groundAsModels
    ? { width: GROUND_ANCHOR_SIZE, height: GROUND_ANCHOR_SIZE, heightMap: new Float32Array(GROUND_ANCHOR_SIZE * GROUND_ANCHOR_SIZE), minHeight: 0, maxHeight: 1 }
    : null;
  const { blob: terBlob } = await exportTer(anchorTer || terData, {
    layerMap: anchorTer ? null : terLayerMap,
    materialNames: anchorTer ? [(pbrResult?.materialNames ?? ['DefaultMaterial'])[0]] : (pbrResult?.materialNames ?? null),
  });
  if (anchorTer) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Anchor terrain: terrain.ter is a flat ${GROUND_ANCHOR_SIZE}×${GROUND_ANCHOR_SIZE} placeholder, ${(GROUND_ANCHOR_SIZE * GROUND_ANCHOR_SQUARE_M).toFixed(1)} m a side, ${GROUND_ANCHOR_DEPTH_M} m under the spawn (the game draws DecalRoads only while a TerrainBlock exists; the map screen frames its box with the roads); the ground itself is models.`);

  beginStep('heightmap', `Encoding the 16-bit heightmap PNG (${size}×${size})…`);
  await yield_();
  let heightmapBlob = await generateHeightmapPng(terData, size);

  beginStep('thumbnail', 'Rendering the level preview thumbnail…');
  await yield_();
  let previewBlob = await generatePreviewBlob(previewTitle || levelDisplayName);
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Thumbnail: the MapNG card with the level's name (${PREVIEW_W}×${PREVIEW_H}); no satellite image.`);

  // (experimental) the ground as models: from the finished heights and the painted surfaces, holes included
  let groundModels = null;
  // (a chunk: its core's squares only; square (i, j), j from the south, is in when its middle is: the square lies
  // between rows j and j + 1 from the south, so its middle is N - j - 0.5 squares from the north edge)
  const chunkSquareFilter = (keep) => {
    if (!Array.isArray(chunkCore)) return keep;
    const N = exportTerrainData.width;
    return (i, j) => { const px = i + 0.5; const py = N - j - 0.5; const inCore = px >= chunkCore[0] && px < chunkCore[2] && py >= chunkCore[1] && py < chunkCore[3]; return inCore && (!keep || keep(i, j)); };
  };
  // a chunk: its ground blended toward its finished neighbours along their shared edges, so the ground models meet
  // exactly; dz kept for what stands on that ground (roads, objects, trees: toNDJSON and the forest)
  if (seamBlend?.target && seamBlend?.weight && exportTerrainData.heightMap.length === seamBlend.target.length) {
    const hm = exportTerrainData.heightMap; const T = seamBlend.target; const Wt = seamBlend.weight; const N = exportTerrainData.width;
    const delta = new Float32Array(hm.length); let moved = 0; let maxD = 0; let over5 = 0;
    for (let k = 0; k < hm.length; k++) {
      const w = Wt[k]; if (!(w > 0) || !Number.isFinite(T[k])) continue;
      const d = (T[k] - hm[k]) * w; hm[k] += d; delta[k] = d; moved++; if (Math.abs(d) > maxD) maxD = Math.abs(d); if (Math.abs(d) > 0.05) over5++;
    }
    const sqC = squareSize;
    // (x, y, z): how far what stands at (x, y) moves with the ground. Given its height z, only what stood ON the
    // ground moves (within SEAM_ON_GROUND_M of it, fading out over SEAM_OFF_GROUND_M): a road in a tunnel or on a
    // deck, a bridge's or a tunnel's model keep their heights, which the ground over or under them never set. (Every
    // road node moved with the ground: a tunnel road held at its neighbour's height stepped 5.9 m at the seam where
    // the two chunks' ground over it differed.)
    const zBase = exportTerrainData.minHeight; const moves = { ground: 0, part: 0, off: 0 }; const roadsHeld = !!seamRoads;
    exportState.chunkZAdjust = (x, y, z) => {
      const fx = Math.max(0, Math.min(N - 1.001, x / sqC + N / 2)); const fy = Math.max(0, Math.min(N - 1.001, N / 2 - 1 - y / sqC));   // (row r from the north is at (N / 2 - 1 - r) squares: the game's grid)
      const c0 = Math.floor(fx); const r0 = Math.floor(fy); const tx = fx - c0; const ty = fy - r0;
      const at = (a) => a[r0 * N + c0] * (1 - tx) * (1 - ty) + a[r0 * N + c0 + 1] * tx * (1 - ty) + a[(r0 + 1) * N + c0] * (1 - tx) * ty + a[(r0 + 1) * N + c0 + 1] * tx * ty;
      const d = at(delta);
      if (!Number.isFinite(z) || d === 0) return d;
      const off = Math.abs(z - (at(hm) - d - zBase));
      let f = off <= SEAM_ON_GROUND_M ? 1 : Math.max(0, 1 - (off - SEAM_ON_GROUND_M) / SEAM_OFF_GROUND_M);
      // (with the neighbours' road heights handed on, a road is already at the neighbour's height where the neighbour
      // has the say: not moved there. A street on a lid over
      // the neighbour's tunnel trench was taken 1.5 to 4.8 m down into the trench at the seam.)
      // (only what is at a neighbour's road height there: a path or a gutter laid on this chunk's own ground follows
      // the ground, as before; held all the same they stepped up to 2 m where four chunks meet)
      // (... and not moved at all, anywhere in the band: a tunnel road in its open cutting, 17 m from a join, was
      // lifted 4.3 m onto the neighbour's ground over the tunnel for 12 m)
      if (roadsHeld && seamRoads.heldAt(x, y, z + zBase)) f = 0;
      if (Math.abs(d) > 0.05) { if (f >= 1) moves.ground++; else if (f > 0) moves.part++; else moves.off++; }
      return d * f;
    };
    exportState.chunkZAdjust.moves = moves;
    seamDebug?.({ levelName: requestedLevelName, N, delta, weight: Wt, target: T, core: chunkCore });
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: seam blend after the terrain steps: ${moved} grid point(s) brought exactly onto the finished neighbours' heights, at most ${maxD.toFixed(3)} m, ${over5} of them by more than 5 cm (what this chunk's own terrain steps changed near the seam after it started on the neighbours' ground); roads, objects and trees standing on that ground move with it (a road in a tunnel or on a deck and a structure's model keep their heights), sidewalk and rail models built before this step do not.`);
  }
  if (groundAsModels) {
    beginStep('ground', 'Building the ground as models…');
    await yield_();
    const t0 = performance.now();
    groundModels = await generateGroundModelDAEs(exportTerrainData, squareSize, {
      layerMap: terLayerMap, materialNames: pbrResult?.materialNames, materialDefs: pbrResult?.materialDefs, keepSquare: chunkSquareFilter(footprint?.keepSquare || groundKeepSquare), maxError: groundMaxError,
      // (the edge wall stands where the level's ground ends, not where a chunk hands over to its neighbour)
      isLevelEdge: (i, j) => { const keep = footprint?.keepSquare || groundKeepSquare; return !keep || !keep(i, j); },
    });
    const gs = groundModels.summary;
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Ground edge: ${gs.skirtTriangles ? `${formatNumber(gs.skirtTriangles, 0)} triangles of wall, ${gs.skirtM} m down from the ground's cut edge (drawn only, no collision)` : 'no edge to wall in (none of this part\'s ground ends at the level\'s edge)'}.`);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Ground models: ${groundModels.tiles.length} tiles of ${gs.tile} squares, ${formatNumber(gs.triangles, 0)} triangles (${formatNumber((100 * gs.triangles) / Math.max(1, gs.fullTriangles), 1)}% of the full grid's ${formatNumber(gs.fullTriangles, 0)}), within ${gs.maxError} m of every grid point; full resolution kept at tile edges, holes and surface changes; ${gs.refinePasses} re-split pass(es) to hold the bound; ${gs.holeTriangles} triangle(s) left open at holes, ${gs.outsideTriangles} outside the grid or the shape; surfaces: ${groundModels.groundModels.join(', ') || 'none'}; ${formatNumber((performance.now() - t0) / 1000, 1)} s.`);
    for (const t of groundModels.tiles) console.log(`${BEAMNG_EXPORT_SERVICE_LOG}   ground_${t.key}: ${formatNumber(t.triangles, 0)} triangles, ${formatNumber((t.data.size ?? t.data.length ?? 0) / 1e6, 1)} MB.`);
  }

  // The surrounding backdrop is terrain too: built here, with the terrain
  // stage, from the finished heights (terrain.ter is written). It ran after
  // the trees, under "Planting nature" on the progress card.
  let backdropDaeBlob = null;
  let backdropTextureFiles = [];
  let backdropMaterialNames = [];
  let backdropDiagnostics = null;
  let backdropHeights = null;
  if (includeBackdrop && isTurned(exportTerrainData.bounds)) {
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Backdrop: asked for, left out: the map is turned (${exportTerrainData.bounds.angle} degrees) and the surrounding tiles are still cut north-up (services/surroundingTiles.js); the level ends at the map's edge.`);
  } else if (includeBackdrop) {
    // (its tiles are in the download cache: the export's data step fetched them)
    beginStep('backdrop', `Building the surrounding backdrop (${backdropElevationSource === 'global30m' ? 'global 30 m' : backdropElevationSource.toUpperCase()} elevation + satellite imagery, 8 tiles)…`);
    await yield_();
    // The backdrop reads the map's footprint, its source and the terrain's
    // border (the seam strips): kept in the step cache by those, a re-export
    // that changed something else (trees, a name) reuses it
    const border = new Uint16Array(4 * size);
    for (let i = 0; i < size; i++) {
      const q = (idx) => Math.max(0, Math.min(65535, Math.floor((exportTerrainData.heightMap[idx] - terrainBase) * (65536 / terrainBlockMaxHeight))));
      border[i] = q(i); border[size + i] = q((size - 1) * size + i); border[2 * size + i] = q(i * size); border[3 * size + i] = q(i * size + size - 1);
    }
    const backdropKey = stepHash('backdrop', BACKDROP_CODE(), exportTerrainData.bounds, size, squareSize, worldSize, backdropElevationSource,
      backdropElevationSource === 'gpxz' ? String(backdropGpxzApiKey || '').length : 0, terrainBlockZ, terrainBlockMaxHeight, border,
      JSON.stringify(backdropImageryFetch({ quality: backdropImagery, bounds: exportTerrainData.bounds, stitchLimit: backdropStitchLimit })));
    const { value: backdropResult, reused: backdropReused } = await cachedStep(options.stepCache || null, backdropKey, () => generateTerrainBackdropDAE(exportTerrainData, worldSize, {
      elevationSource: backdropElevationSource,
      gpxzApiKey: backdropGpxzApiKey,
      imagery: backdropImagery,
      stitchLimit: backdropStitchLimit,
      onProgress: (text, fraction) => report(`Backdrop: ${String(text).replace(/\.\.\.$/, '…')}`, fraction),
      // (the terrain's border as terrain.ter encodes it, for the seam strips)
      seam: {
        width: size, height: size, squareSize,
        zAt: (i, r) => {
          const h = exportTerrainData.heightMap[r * size + i];
          const q = Math.max(0, Math.min(65535, Math.floor((h - terrainBase) * (65536 / terrainBlockMaxHeight))));
          return terrainBlockZ + (q * terrainBlockMaxHeight) / 65536;
        },
      },
    }));
    if (backdropReused) {
      reusedSteps.push('backdrop');
      report('Backdrop: the same as the last export\'s (nothing it reads changed)', 1);
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Backdrop reused from the last export (step cache).`);
    }
    backdropDaeBlob = backdropResult?.daeBlob ?? null;
    backdropTextureFiles = backdropResult?.textureFiles ?? [];
    backdropMaterialNames = backdropResult?.materialNames ?? [];
    backdropDiagnostics = backdropResult?.diagnostics ?? null;
    backdropHeights = backdropResult?.heights ?? null;
  }

  // The level ZIP, open from here: the big model files (building and sidewalk tiles) go in as each step makes
  // them, compressed in the background, and only their names and places are kept; held as text until the
  // end, a dense downtown's tiles were the export's memory peak (28 GB at 8 km, scratch/memprobe).
  const zip = new JSZip();
  // Entry sizes for the compression progress (JSZip keeps none it exposes).
  const zipEntryBytes = new Map();
  const addZipFile = zip.file.bind(zip);
  const entryDate = zipEntryDate();
  // Big entries compressed as they come, natively and in the background: a
  // city's model text (7 GB at 8 km) freed as the export goes on, not all
  // held for the zip at the end (its memory peak) and compressed then.
  const zipCompressor = await createZipCompressor(JSZip).catch(() => null);
  const EAGER_ZIP_BYTES = 1024 * 1024;
  // (arguments passed on as given: zip.file(name) alone reads an entry)
  zip.file = (...args) => {
    let bytes = 0;
    if (args.length > 1 && typeof args[0] === 'string') {
      bytes = byteSizeOf(args[1]);
      zipEntryBytes.set(args[0], bytes);
      args[2] = { date: entryDate, ...(args[2] || {}) };
    }
    const out = addZipFile(...args);
    if (zipCompressor && bytes >= EAGER_ZIP_BYTES) zipCompressor.add(zip.files[args[0]]);
    return out;
  };
  const base = `levels/${levelName}`;
  const toZipBinary = async (value) => {
    if (!value) return value;
    if (value instanceof Uint8Array || value instanceof ArrayBuffer) return value;
    if (typeof value.arrayBuffer === 'function') {
      return new Uint8Array(await value.arrayBuffer());
    }
    return value;
  };
  let osmDaeBlob = null;
  let buildingTileDaes = [];
  const buildingReport = { dragGrade };
  if (includeBuildings) {
    const damCount = (decalRoads.structureGraph?.dams || []).length;
    beginStep('buildings', `Building textured 3D buildings (${(exportTerrainData.osmFeatures || []).filter((f) => f.type === 'building').length} OSM footprints${damCount ? `, ${damCount} dam${damCount === 1 ? '' : 's'}` : ''})…`);
    await yield_();
    const buildingInputs = {
      raceways: groundCarriageways.filter((cw) => cw.highway === 'raceway'),
      gateRoads: gateWaysOf(exportTerrainData, groundCarriageways, squareSize),
      // (the dams the roads were pinned to: one crest for the road and the concrete)
      dams: decalRoads.structureGraph?.dams || null,
      replace: liftedBuildings,
    };
    // (kept in the step cache by the shaped terrain and these: a re-export
    // that changed only trees or a name reuses the buildings)
    const stepCode = options.stepCodeVersion || STEP_CODE_BUILD;
    const buildingsKey = stepCode ? stepHash('buildings', STEP_CACHE_VERSION, stepCode, terrainFingerprint(exportTerrainData), worldSize, jsonOf(buildingInputs)) : null;
    // (each tile into the zip as its worker hands it over, compressed in the background; the step keeps only
    // its name, place and, for the step cache, its compressed bytes: services/zipCompress.js packedOf / putPacked)
    // (a line under the progress bar for each part, the bar by how long each took on a dense 8 km downtown)
    const BUILDING_PARTS = {
      choose: ['Choosing which buildings to build…', 0],
      tiles: ['Building 3D buildings: {done} of {n} groups…', 0.05],
      extras: ['Building fountains, pools, fields and stands…', 0.85],
      pack: ['Putting the building models into the level…', 0.93],
    };
    const buildingPart = (key, v = {}) => {
      const [text, at] = BUILDING_PARTS[key] || [];
      if (text && currentStep?.phase === 'buildings') report(text.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? ''), at + (key === 'tiles' && v.n ? 0.8 * (v.done / v.n) : 0));
    };
    const tileName = (key) => `${base}/map_assets/custom_assets/osm_objects/buildings/bld_${key}.dae`;
    const onTile = zipCompressor ? (t) => {
      // (the model text comes as a Blob, which JSZip reads in Node only as bytes: handed over as their promise)
      const isBlob = typeof Blob !== 'undefined' && t.data instanceof Blob;
      zip.file(tileName(t.key), isBlob ? t.data.arrayBuffer().then((b) => new Uint8Array(b)) : t.data);
      if (isBlob) zipEntryBytes.set(tileName(t.key), t.data.size);
      zipCompressor.add(zip.files[tileName(t.key)]);
      return { key: t.key, origin: t.origin, handedOver: true };
    } : null;
    const { value: built, reused: buildingsReused } = await cachedStep(options.stepCache || null, buildingsKey, async () => {
      const stats = { dragGrade };
      const out = await generateOSMObjectsDAE(exportTerrainData, worldSize, stats, { ...buildingInputs, onTile, onStatus: buildingPart });
      let tiles = out?.tiles || [];
      if (onTile && tiles.some((t) => t.handedOver)) {
        buildingPart('pack');
        await zipCompressor.drain();
        let unpacked = 0;
        tiles = await Promise.all(tiles.map(async (t) => {
          if (!t.handedOver) return t;
          const kept = await zipCompressor.keepableOf(zip.files[tileName(t.key)]);
          if (!kept.packed) unpacked++;
          return { key: t.key, origin: t.origin, ...kept, inZip: true };
        }));
        console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Building tiles kept for the step cache: ${tiles.length - unpacked} compressed, ${unpacked} as plain bytes (small or not compressed).`);
      }
      return out ? { data: out.data || null, tiles, report: stats } : { data: null, tiles: [], report: stats };
    });
    const osm = built;
    Object.assign(buildingReport, built?.report || {});
    if (buildingsReused) { reusedSteps.push('buildings'); console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Buildings reused from the last export (step cache).`); }
    osmDaeBlob = osm?.data || null;
    buildingTileDaes = [];
    for (const t of osm?.tiles || []) {
      const name = tileName(t.key);
      // (put in already as it was made; from the step cache: its compressed bytes, or its text)
      if (!(t.inZip && !buildingsReused && zip.files[name])) {
        if (t.packed && zipCompressor) { zipCompressor.putPacked(zip, name, t.packed); zipEntryBytes.set(name, t.packed.size); }
        else if (t.data) { zip.file(name, await toZipBinary(t.data)); zipCompressor?.add(zip.files[name]); }
      }
      buildingTileDaes.push({ key: t.key, origin: t.origin });
    }
    buildingReport.tiles = buildingTileDaes.length;
  } else {
    await yield_();
  }

  beginStep('water', includeWater ? 'Building water: sea level plane, lakes and rivers…' : 'Building the sea level water plane…');
  await yield_();
  // Always emit a sea-level WaterPlane; includeWater toggles only inland OSM-derived water.
  const waterStats = { lakes: {}, rivers: {} };
  // Tunnels stay dry: water over a tube stops at its roof, none in a trench;
  // reaching under sea level, the sea is blocks around them, not the plane
  const dryZones = tunnelDryZones(tunnelList);
  const seaZ = -(Number(exportTerrainData.minHeight) || 0) + (Number(seaLevelOffset) || 0);
  // a plane floods every cut below sea level: the sea as blocks over the
  // ground that was below it when a tunnel or a cut (a road sunk under a
  // bridge, a trench) now reaches under it
  let cutBelowSea = false;
  if (exportTerrainData.heightMap !== sourceHeightMap) {
    const seaAbs = seaZ + (Number(exportTerrainData.minHeight) || 0);
    const hm = exportTerrainData.heightMap;
    // (sea floor lowered under the sea is no cut: it was counted as one, the sea became blocks, and the blocks
    // left that very floor dry, which on the global 30 m data is the whole strip along the shore)
    for (let i = 0; i < hm.length && !cutBelowSea; i++) cutBelowSea = hm[i] < seaAbs && sourceHeightMap[i] >= seaAbs && !(seaFloor && seaFloor.has(i));
  }
  // (and ground below sea level the sea can't reach, a polder or a desert
  // basin: the plane flooded it; the blocks fill only what joins the edge)
  // (where the edge is open water: the land cover's water or no data, the
  // open sea, in runs of 200 m or more; not a polder's ditch)
  // (no land cover, WorldCover unreachable: the map's own coastline or sea
  // decides; none mapped, nothing comes in from the edge: an inland polder or
  // basin stays dry rather than flooded by a ditch at the edge)
  const hasMappedSea = (exportTerrainData.osmFeatures || []).some((f) => f?.type === 'coastline' || ['sea', 'ocean'].includes(String(f?.tags?.place || '').toLowerCase()) || f?.tags?.natural === 'bay');
  const seaAtUV = openWaterAtEdge(exportTerrainData.landCover, exportTerrainData.width * squareSize) ?? (hasMappedSea ? null : () => false);
  const inlandBelowSea = !cutBelowSea && hasInlandBelowSea(sourceHeightMap, exportTerrainData.width, exportTerrainData.height,
    seaZ + (Number(exportTerrainData.minHeight) || 0), 16 / squareSize, { seaAt: seaAtUV });
  if (inlandBelowSea) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Ground below sea level the sea doesn't reach: the sea as blocks, not one plane.`);
  const seaAsBlocks = (tunnelList.length > 0 && tunnelsBelow(tunnelList, seaZ)) || cutBelowSea || inlandBelowSea;
  const seaObjects = seaAsBlocks
    ? buildSeaBlockObjects(exportTerrainData, squareSize, biome, seaLevelOffset, dryZones, tunnelList, sourceHeightMap, seaAtUV, seaFloor,
      lakePlan?.lakes?.length ? (x, y) => lakePlan.lakes.some((l) => l.level > seaZ + 0.02 && l.poly.contains(x, y)) : null)
    : [buildSeaLevelWaterPlane(exportTerrainData, biome, seaLevelOffset)];
  waterStats.sea = seaAsBlocks ? { blocks: seaObjects.length } : { plane: true };
  waterStats.pools = {};
  // the water out over the backdrop (the lakes, ponds and rivers round the
  // map, from the data step), unless water is off or background areas are drawn
  let backdropWater = null;
  if (includeWater && includeBackdrop && backdropHeights?.length && options.surroundingWater?.length && !bgMask) {
    try {
      const ws = exportTerrainData.width * squareSize;
      const backdropAt = backdropHeightSampler(backdropHeights, { bounds: exportTerrainData.bounds, worldSize: ws, minHeight: Number(exportTerrainData.minHeight) || 0 });
      const groundAt = (x, y) => (Math.abs(x) <= ws / 2 && Math.abs(y) <= ws / 2 ? getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize) : backdropAt(x, y));
      const around = planBackdropWater({ features: options.surroundingWater, bounds: exportTerrainData.bounds, worldSize: ws, groundAt, mapLakes: lakePlan?.lakes || [], seaZ });
      // (a lake crossing the edge: the map's blocks for it end where the backdrop's begin)
      if (lakePlan && around.mapTrim.size) {
        lakePlan.tiles = lakePlan.tiles.flatMap((t) => (around.mapTrim.has(t.lake) ? [insidePart(t, around.innerHalf)].filter(Boolean) : [t]));
      }
      // (the backdrop's ground under them is its 30 m lake surface, centimetres
      // down: read as deep, murky water, not the photo through a film of it;
      // one depth for all: the map's terrain the depth reads stops at its edge)
      const blocks = buildWaterBlockObjects(exportTerrainData, squareSize, biome, {}, [], { tiles: around.tiles, stats: {} })
        .map((o) => ({ ...o, clarity: 0, depthGradientMax: 2, waterFogDensity: 4, scale: [o.scale[0], o.scale[1], 12] }));
      const rivers = buildRiverObjects(exportTerrainData, squareSize, biome, [], {}, [], { rivers: around.rivers, stats: {} })
        .map((o) => ({ ...o, name: `backdrop_${o.name}` }));
      backdropWater = [...blocks, ...rivers];
      waterStats.backdrop = { lakes: around.stats.lakes, blocks: blocks.length, rivers: rivers.length, smallLeftOut: around.stats.smallLeftOut };
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Water over the backdrop: ${blocks.length} lake WaterBlocks (${around.stats.lakes} lakes; ${around.stats.smallLeftOut} small ponds left out), ${rivers.length} rivers (${around.stats.streamsLeftOut} streams that never reach the map left out).`);
    } catch (err) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Water over the backdrop skipped: ${err?.message || err}`);
    }
  }
  const waterObjects = [
    ...(built('sea') ? seaObjects : []),
    ...(includeBuildings ? buildPoolWaterObjects(exportTerrainData, squareSize, biome, waterStats.pools) : []),
    ...(includeWater
      ? [
          ...buildWaterBlockObjects(exportTerrainData, squareSize, biome, waterStats.lakes, dryZones, lakePlan),
          ...buildRiverObjects(exportTerrainData, squareSize, biome,
            riverRoads(), waterStats.rivers, dryZones, riverPlan),
        ]
      : []),
  ];
  if (backdropWater) appendAll(waterObjects, backdropWater);
  Object.defineProperty(waterObjects, 'stats', { value: waterStats, enumerable: false });
  if (includeWater) {
    const kinds = Object.entries(waterStats.lakes.byKind || {});
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Still water looks: ${kinds.length ? kinds.map(([k, n]) => `${n} ${k} tile(s)${STILL_WATER_LOOKS[k] ? '' : ' (the biome\'s look)'}`).join(', ') : 'no lake tiles'}.`);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Water: ${waterStats.lakes.tiles ?? 0} lake tiles in ${waterStats.lakes.lakes ?? 0} lakes (${waterStats.lakes.riverAreas ?? 0} of them wide or tidal rivers), ${waterStats.rivers.pieces ?? 0} rivers; left out ${waterStats.rivers.dry ?? 0} dry washes, ${waterStats.rivers.underground ?? 0} culverts, ${waterStats.rivers.otherKinds ?? 0} drains/ditches, ${waterStats.lakes.dry ?? 0} dry lakes; ${waterStats.rivers.cutAtRoads ?? 0} cut at roads.`);
  }
  const cloudObjects = buildCloudObjects(biome);

  beginStep('furniture', 'Placing barriers, fences, road signs, traffic lights, lamps, benches and fuel stations…');
  // (a line under the progress bar for each part; the bar by how long each took on a dense 8 km downtown)
  const FURNITURE_PARTS = {
    barriers: ['Placing barriers, fences and guardrails…', 0],
    gutters: ['Laying gutters along the curbs…', 0.3],
    corners: ['Filling the road surface inside rounded curbs…', 0.35],
    walls: ['Building sidewalk walls and decks…', 0.4],
    plazas: ['Paving pedestrian squares and courtyards…', 0.45],
    wingWalls: ['Raising platforms and islands, building wing walls and quay walls…', 0.78],
    monuments: ['Building monuments…', 0.85],
    signs: ['Placing road signs…', 0.86],
    lights: ['Placing street lamps, benches, bus stops and other mapped objects…', 0.97],
    boats: ['Mooring boats at the piers and marinas…', 0.99],
  };
  // (then a moment for the line to reach the window: the export's own process sends it only between steps)
  const furniturePart = async (key) => { const [text, at] = FURNITURE_PARTS[key] || []; if (text && currentStep?.phase === 'furniture') { report(text, at); await yield_(); } };
  await furniturePart('barriers');
  await yield_();
  const onDrawnRoad = buildClearanceIndex(groundWithRings.map((cw) => ({ points: cw.nodes, half: cw.half })));
  const gateWays = gateWaysOf(exportTerrainData, groundCarriageways, squareSize);
  // (roads only painted on the terrain count too: a leaf stood in a divided entrance's other lane)
  const onAnyWay = buildClearanceIndex(gateWays.map((w) => ({ points: w.pts, half: w.half })));
  const barrierObjects = includeNativeBarriers
    ? buildNativeBarrierObjects(exportTerrainData, squareSize, biome, {
      skipAt: (x, y, z) => onDrawnRoad(x, y, 0.3) || underDeck(x, y, z - 1, z + 2),
      // guardrail / fence runs: not under a deck they run along (OSM's railing
      // of the bridge, which has its own parapets, stood on the road under it)
      skipLineAt: (x, y, z, yaw) => bridgeDecks.length > 0 && alongDeck(bridgeDecks, x, y, z, yaw),
      gateWays,
      trackGates: buildingReport.stats?.trackGates || [],
      gateFree: (x, y) => !onDrawnRoad(x, y, 0.15) && !onAnyWay(x, y, 0.15),
      // guardrails along roads on dams (services/dams.js), on the crest
      extra: damGuardrails(decalRoads.structureGraph).map(({ pts, z }) => {
        const b = exportTerrainData.bounds; const ws = exportTerrainData.width * squareSize;
        return {
          type: 'barrier', id: 'dam_rail', tags: { barrier: 'guard_rail' },
          geometry: pts.map(([x, y]) => levelLatLng(b, x, y, ws)),
          __zAt: (x, y) => { let best = Infinity; let zz = z[0]; pts.forEach(([px, py], i) => { const d = (px - x) ** 2 + (py - y) ** 2; if (d < best) { best = d; zz = z[i]; } }); return zz; },
        };
      }),
    })
    : [];
  const barrierFolderItems = buildBarrierFolderItems(barrierObjects);
  {
    // (what the barrier step placed, by model, and the gates it opened: the export log names every step's result)
    const byModel = {};
    for (const o of barrierObjects) { const k = String(o.shapeName || o.shapeFile || '?').split('/').pop(); byModel[k] = (byModel[k] || 0) + 1; }
    const models = Object.entries(byModel).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${k}`).join(', ');
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Barriers: ${includeNativeBarriers ? `${barrierObjects.length} object(s)${models ? ` (${models})` : ''}${barrierObjects.gateStats?.length ? `; open gates and openings: ${barrierObjects.gateStats.map(([k, v]) => `${v} ${k}`).join(', ')}` : ''}` : 'none (the game\'s barrier models are switched off for this export)'}.`);
  }
  // divided fast roads: the game's jersey barriers down a narrow median
  for (const [i, line] of (sidewalks.medianRuns?.jersey || []).entries()) {
    for (let k = 0; k + 1 < line.length; k++) {
      const [ax, ay, az] = line[k]; const [bx, by, bz] = line[k + 1];
      barrierObjects.push({
        __parent: 'Barriers', class: 'TSStatic', name: `median_barrier_${i}_${k}`, persistentId: generatePersistentId(),
        position: [roundTo((ax + bx) / 2, 3), roundTo((ay + by) / 2, 3), roundTo((az + bz) / 2 + 0.05, 3)],
        rotationMatrix: rotationMatrixFromYaw(Math.atan2(by - ay, bx - ax) + Math.PI / 2),
        shapeName: part('NATIVE_BARRIER.jersey').shapeFile, useInstanceRenderData: true,
      });
    }
  }
  await furniturePart('gutters');
  // gutters along the curbs, broken where a curb is lowered: the game's own
  // gutter1 decal (West Coast USA's settings at half its width; solid
  // concrete read as a pale band on the road)
  if (Array.isArray(decalRoads) && sidewalks.runs.length) {
    const gutters = gutterLines(sidewalks).flatMap((nodes, i) => {
      const decal = makeRoadDecal(nodes.map(([x, y, z]) => [x, y, z + 0.1, GUTTER_WIDTH_M]), `gutter_${i}`, 'gutters', {
        material: GUTTER_MATERIAL, renderPriority: 5, breakAngle: 3, textureLength: 16, distanceFade: [200, 50],
      });
      return decal ? [decal] : [];
    });
    if (gutters.length) decalRoads.push({ class: 'SimGroup', name: 'gutters', persistentId: generatePersistentId(), __parent: 'Decal_Roads', __items: gutters });
  }
  await furniturePart('corners');
  // the road inside each rounded curb, in its street's own surface (the two
  // streets' decals leave the corner's triangle of ground bare)
  if (Array.isArray(decalRoads) && sidewalks.corners?.length) {
    const americas = getMarkingStyle(exportTerrainData.roadRules) === 'americas';
    // A junction has one surface: the greatest street's of all that meet
    // there (the one the others are cut back to, cutSurfaceAtOtherSurfaces),
    // and every corner around it takes that surface, even a corner between
    // two brick arms of an asphalt crossing.
    const score = (st) => (SURFACE_RANK[String(st.highway ?? '').replace(/_link$/, '')] ?? 1) * 2 + (pavingOf(st.surface, { americas }) ? 0 : 1);
    const junctionIndex = buildCarriagewayIndex(groundCarriageways);
    const byOwner = new Map(groundCarriageways.map((cw) => [cw.owner, cw]));
    const junctionStreets = (x, y) => carriagewaysAt(junctionIndex, x, y, CORNER_JUNCTION_REACH_M)
      .map((h) => byOwner.get(h.owner)).filter((cw) => cw && surfaceKeyOf(cw.tags, americas) !== 'unpaved')
      .map((cw) => ({ surface: cw.tags?.surface, highway: cw.highway }));
    const patches = cornerPatches(sidewalks.corners).flatMap((patch, i) => {
      // (the triangle's tip at the corner point; the band's middle)
      const tip = patch.band ? patch.nodes[patch.nodes.length >> 1] : patch.nodes[patch.nodes.length - 1];
      const streets = [...(patch.streets || [{ surface: patch.surface }]), ...junctionStreets(tip[0], tip[1])];
      const key = surfaceKeyOf({ surface: streets.reduce((a, b) => (score(b) > score(a) ? b : a)).surface }, americas);
      const { material, textureLength } = surfaceLook(key === 'unpaved' ? 'asphalt' : key);
      const decal = makeRoadDecal(patch.nodes, `corner_paving_${i}`, 'corner_paving', { material, renderPriority: 14, breakAngle: 3, textureLength, distanceFade: [300, 100] });
      return decal ? [decal] : [];
    });
    if (patches.length) decalRoads.push({ class: 'SimGroup', name: 'corner_paving', persistentId: generatePersistentId(), __parent: 'Decal_Roads', __items: patches });
  }
  await furniturePart('walls');
  // the sidewalks' shape, with the decks on the walls now the walls stand
  const wallDeckMesh = buildWallDeckMesh(sidewalks.wallDecks, barrierObjects.wallTops, { sidewalkLook });
  if (wallDeckMesh) sidewalks.meshes.push(wallDeckMesh);
  await furniturePart('plazas');
  // pedestrian squares, paved on the terrain as it now lies (plazas.js)
  if (includeRoads) {
    const toW = (p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0);
    // (not one mapped unpaved, surface=dirt / grass / gravel / sand ...: a dirt pitch or a green is ground, painted in its
    // material (osmTerrainMaterials roadGroundMat); it was laid in concrete pavers, the fallback for an unknown surface)
    const allSquares = (exportTerrainData.osmFeatures || []).filter(isPlaza);
    const unpavedSquares = allSquares.filter((f) => unpavedSurface(f.tags.surface));
    const squares = allSquares.filter((f) => !unpavedSurface(f.tags.surface))
      .map((f) => ({ ring: f.geometry.map(toW), surface: plazaSurface(f.tags.surface) }));
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Pedestrian squares: ${squares.length} paved in their surface; ${unpavedSquares.length} mapped unpaved left as ground${unpavedSquares.length ? ` (${[...new Set(unpavedSquares.map((f) => f.tags.surface))].join(', ')})` : ''}.`);
    // courtyards: flagstone, their footways laid as bordered brick paths
    // (in grass with dirt paths a courtyard read as a park in a box)
    const footways = (exportTerrainData.osmFeatures || [])
      .filter((f) => f.type === 'road' && ['footway', 'path', 'pedestrian', 'steps'].includes(f.tags?.highway) && f.tags?.area !== 'yes' && f.geometry?.length >= 2)
      .map((f) => ({ nodes: f.geometry.map(toW), half: courtyardPathHalf(f.tags) }));
    // (an open one with trees or green mapped in it is a garden: its ground
    // left as it is, only the paths laid; courtyardPaved)
    const features = exportTerrainData.osmFeatures || [];
    const trees = features.filter((f) => f.type === 'vegetation' && f.tags?.natural === 'tree' && f.tags.procedurally_generated !== 'yes' && f.geometry?.length).map((f) => toW(f.geometry[0]));
    const greens = features.filter((f) => f.geometry?.length >= 4 && (['grass', 'meadow', 'village_green', 'flowerbed'].includes(f.tags?.landuse) || ['garden', 'park'].includes(f.tags?.leisure) || ['grassland', 'scrub', 'wood'].includes(f.tags?.natural)))
      .map((f) => f.geometry.map(toW));
    for (const f of features.filter(isCourtyard)) {
      const ring = f.geometry.map(toW);
      const inside = (q) => { let k = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if (((ring[i][1] > q[1]) !== (ring[j][1] > q[1])) && (q[0] < ((ring[j][0] - ring[i][0]) * (q[1] - ring[i][1])) / (ring[j][1] - ring[i][1]) + ring[i][0])) k = !k; return k; };
      const centroid = (r) => [r.reduce((a, q) => a + q[0], 0) / r.length, r.reduce((a, q) => a + q[1], 0) / r.length];
      const green = trees.some(inside) || greens.some((g) => inside(centroid(g)));
      squares.push({ ring, surface: f.tags.surface ? plazaSurface(f.tags.surface) : 'flagstone', paved: courtyardPaved(f.tags, green), paths: footways.filter((w) => w.nodes.some(inside)) });
    }
    if (squares.length) {
      const plazas = buildPlazaMeshes(squares, {
        drape: terrainDrape(exportTerrainData, squareSize),
        buildings: (exportTerrainData.osmFeatures || [])
          .filter((f) => f.type === 'building' && f.geometry?.length > 2 && !isRaisedBuildingPart(f.tags))
          .map((f) => f.geometry.map(toW)),
        roads: groundCarriageways.map((cw) => ({ nodes: cw.nodes, half: cw.half })),
        // (the water drawn inside a square: not paved; beamngWater.js isLakeWater's kinds and the rest drawn as areas)
        water: (exportTerrainData.osmFeatures || [])
          .filter((f) => f.type === 'water' && f.geometry?.length > 3 && !f.tags?.waterway)
          .map((f) => f.geometry.map(toW)),
      });
      appendAll(sidewalks.meshes, plazas.meshes);
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Plazas: ${plazas.count} of ${squares.length} pedestrian square(s) and courtyard(s) paved, ${plazas.triangles} triangles; ${plazas.waterCut} cut round the water drawn inside them.`);
    }
    // railway platforms, raised beside their track (platforms.js)
    if (built('platforms') && built('railways')) {
      const pf = (exportTerrainData.osmFeatures || []).filter((f) => f.tags?.railway === 'platform' && f.geometry?.length >= 2 && f.tags.location !== 'underground' && !(Number.parseInt(f.tags.layer, 10) < 0));
      if (pf.length) {
        const res = buildPlatformMeshes(pf.map((f) => ({ points: f.geometry.map(toW), width: Number.parseFloat(f.tags.width) })), {
          groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
          tracks: (railways?.lines || []).filter((l) => l.z),
        });
        appendAll(sidewalks.meshes, res.meshes);
        console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Platforms: ${res.count} of ${pf.length} railway platform(s) raised beside their track, ${res.triangles} triangles.`);
      }
    }
    // traffic islands and roundabout centres mapped as a closed kerb (barrier=kerb): a kerb 30 cm wide and 15 cm high
    // round them, their inside left to the ground as painted (grass or paving; a concrete top had the grass growing
    // through it); a small one (60 m² or less, a splitter between lanes) a solid concrete slab. An open kerb line is a street's curb, which the sidewalks build already
    {
      const ringArea = (r) => { let s = 0; for (let a = 0, b = r.length - 1; a < r.length; b = a++) s += (r[b][0] + r[a][0]) * (r[b][1] - r[a][1]); return Math.abs(s) / 2; };
      const inRingW = (x, y, r) => { let k = false; for (let a = 0, b = r.length - 1; a < r.length; b = a++) if (((r[a][1] > y) !== (r[b][1] > y)) && (x < ((r[b][0] - r[a][0]) * (y - r[a][1])) / (r[b][1] - r[a][1]) + r[a][0])) k = !k; return k; };
      const nearRingW = (x, y, r, d) => { for (let a = 0, b = r.length - 1; a < r.length; b = a++) { const vx = r[a][0] - r[b][0]; const vy = r[a][1] - r[b][1]; const L = vx * vx + vy * vy || 1e-9; const u = Math.max(0, Math.min(1, ((x - r[b][0]) * vx + (y - r[b][1]) * vy) / L)); if (fastHypot(r[b][0] + vx * u - x, r[b][1] + vy * u - y) < d) return true; } return false; };
      const medianPoints = (sidewalks.medianRuns || []).flatMap((run) => run.points || []);
      const islands = (exportTerrainData.osmFeatures || []).filter((f) => f.tags?.barrier === 'kerb' && f.geometry?.length > 3
        && f.geometry[0].lat === f.geometry[f.geometry.length - 1].lat && f.geometry[0].lng === f.geometry[f.geometry.length - 1].lng)
        .map((f) => ({ points: f.geometry.map(toW), width: 0.3, over: Number.parseFloat(f.tags.height) > 0 && Number.parseFloat(f.tags.height) < 0.5 ? Number.parseFloat(f.tags.height) : 0.15 }))
        .filter((pl) => { const A = ringArea(pl.points); return A >= 3 && A <= 4000; })
        // (not where the sidewalks built a divided road's median already: that median is the island, its kerbs and slab)
        .filter((pl) => !medianPoints.some(([x, y]) => inRingW(x, y, pl.points) || nearRingW(x, y, pl.points, 1)))
        // (a small one, a splitter between lanes, solid concrete; a larger one a kerb round its ground)
        .map((pl) => ({ ...pl, strip: ringArea(pl.points) > 60 }));
      if (islands.length) {
        const res = buildPlatformMeshes(islands, { groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize), drape: terrainDrape(exportTerrainData, squareSize), topSet: 'concrete', sideSet: 'concrete', name: 'kerb_islands' });
        appendAll(sidewalks.meshes, res.meshes);
        console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Kerbed islands: ${res.count} traffic island(s) and roundabout centre(s) raised, ${res.triangles} triangles.`);
      }
    }
  }
  await furniturePart('wingWalls');
  // wing walls: the walls a road's fill stands behind beside a bridge's end (structures/wingWalls.js). The terrain
  // there has steep sides by design; bare, they showed as rows of teeth at every raised bridge approach
  if (includeRoads && sg?.classes && sg.profile?.z && Array.isArray(sidewalks.meshes)) {
    // (every carriageway, decks too: at a divided street's bridge end the other carriageway is still on its deck,
    // and the walls of the one beside it stood across its lanes, South Church Street over the Reedy)
    // (and every other drawn road: the service roads have no carriageway entry, and a street's walls stood across a
    // service road crossing it in Tignes; each at its drawn width, keyed by its segment as the carriageways are)
    const wallCws = (decalRoads.carriageways || groundCarriageways).filter((cw) => !cw.tunnel);
    const cwOwners = new Set(wallCws.map((cw) => cw.owner));
    const drawnOnly = [];
    for (const g of Array.isArray(decalRoads) ? decalRoads : []) {
      for (const d of g.__items || []) {
        // (a road's base layer: its name ends _b, or _b1, _b2 where it was split; a piece split at a bridge carries
        // no owner: keyed by the OSM way and segment its name holds, as the graph's edges are)
        if (!/_b\d*$/.test(d.name || '') || !(d.nodes?.length >= 2)) continue;
        const way = (d.name.match(/(\d+_seg_\d+)/) || [])[1];
        const owner = d.__owner !== undefined ? d.__owner : way ? `way:${way}` : null;
        if (owner === null || cwOwners.has(owner)) continue;
        const halfAt = d.nodes.map((nd) => (Number(nd[3]) || 0) / 2);
        drawnOnly.push({ owner, nodes: d.nodes, half: Math.max(...halfAt), halfAt });
      }
    }
    const cwIndexW = buildCarriagewayIndex(wallCws.concat(drawnOnly));
    const runs = wingWallRuns(sg, {
      groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
      // (not its own road, nor the road it carries straight on into at a node: a station at a node lies on the next
      // piece's pavement too; an arm joining at an angle is another road)
      onOtherRoad: (() => {
        const sameRoad = wingWallSameRoad(sg);
        return (x, y, k) => isOnOtherCarriageway(cwIndexW, x, y, 0, (owner) => sameRoad[k]?.has(owner));
      })(),
      shoulderM: Math.max(1, squareSize), slopeM: Math.max(2, 2 * squareSize),
      // (only along roads that are drawn: the graph holds ways the decals leave out)
      drawn: (() => { const owners = new Set((decalRoads.carriageways || []).map((cw) => cw.owner)); return (e) => owners.has(e.seg); })(),
    });
    // (a test hook, as __MAPNG_STRUCT_DEBUG: the runs, for a map of the walls)
    if (typeof globalThis.__MAPNG_WALL_DEBUG === 'function') globalThis.__MAPNG_WALL_DEBUG(runs);
    if (runs.gentleSkipped > 0) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Wing walls: ${runs.gentleSkipped} station(s) over the ground beside them but along a bank the terrain draws cleanly (the run's typical side drops less than 1.2 m within a square): no wall.`);
    if (runs.loneSkipped > 0) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Wing walls: ${runs.loneSkipped} run(s) under 4 m long left out (a stub, not a wall).`);
    const mesh = buildWingWallMesh(runs, PLAZA_MATERIAL('concrete'), plazaTileM('concrete'));
    if (mesh) {
      sidewalks.meshes.push(mesh);
      const len = runs.reduce((s, r) => s + r.stations.slice(1).reduce((q, st, i) => q + fastHypot(st.x - r.stations[i].x, st.y - r.stations[i].y), 0), 0);
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Wing walls: ${runs.length} run(s), ${Math.round(len)} m, beside raised roads at bridge ends.`);
    }
  }
  // quay walls: the wall a town's ground stands behind at the water's edge (quayWalls.js). In the terrain a river
  // wall or a canal's quay is a steep bank of ground, smeared and toothed; a block stands over it.
  if (includeRoads && shaping.bridges !== false && Array.isArray(sidewalks.meshes) && exportTerrainData.heightMap !== terrainData?.heightMap) {
    // (a town's ground: every mapped way, walked or driven, and every building, marked on a coarse grid)
    const town = new Set();
    const markTown = (x, y) => town.add(`${Math.floor(x / QUAY_TOWN_REACH_M)},${Math.floor(y / QUAY_TOWN_REACH_M)}`);
    for (const f of exportTerrainData.osmFeatures || []) {
      // (paths do not make a town: a park's footways along a natural river counted as built-up ground, and Falls
      // Park's granite banks got 958 m of quay wall)
      if (!((f.type === 'road' && !f.tags?.tunnel && !f.tags?.railway && !QUAY_PATH_CLASSES.has(f.tags?.highway)) || f.type === 'building') || !(f.geometry?.length > 1)) continue;
      const q = f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0));
      for (let i = 0; i + 1 < q.length; i++) {
        const L = fastHypot(q[i + 1][0] - q[i][0], q[i + 1][1] - q[i][1]);
        const n = Math.max(1, Math.ceil(L / (QUAY_TOWN_REACH_M / 2)));
        for (let k = 0; k <= n; k++) markTown(q[i][0] + ((q[i + 1][0] - q[i][0]) * k) / n, q[i][1] + ((q[i + 1][1] - q[i][1]) * k) / n);
      }
    }
    const greenRings = (exportTerrainData.osmFeatures || [])
      .filter((f) => f.geometry?.length > 3 && QUAY_GREEN.some(([k, vals]) => vals.has(f.tags?.[k])))
      .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)));
    const inGreen = greenRings.length ? pointInRings(greenRings) : () => false;
    const nearTown = (x, y) => { const cx = Math.floor(x / QUAY_TOWN_REACH_M); const cy = Math.floor(y / QUAY_TOWN_REACH_M); for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (town.has(`${cx + dx},${cy + dy}`)) return true; return false; };
    const lines = (exportTerrainData.osmFeatures || [])
      .filter((f) => (f.type === 'water' || f.type === 'coastline') && f.geometry?.length > 2 && !isUndergroundWater(f.tags) && !WATERWAY_HALF_M[f.tags?.waterway])
      .map((f) => ({ xy: f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)) }));
    const edge = worldSize / 2 - 2 * squareSize;
    const runs = planQuayWalls(lines, {
      groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
      surveyAt: (x, y) => getTerrainHeightAtWorldXY(x, y, terrainData, squareSize),
      // (built-up land cover, or a mapped way or building within reach)
      // (never land mapped green: a park, a garden, a wood, grass or rock behind the bank is a natural bank)
      hardAt: (x, y) => !inGreen(x, y) && (landCoverAt(exportTerrainData.landCover, worldSize, x, y) === WC.BUILT || nearTown(x, y)),
      skipAt: (x, y) => Math.abs(x) > edge || Math.abs(y) > edge,
    });
    if (typeof globalThis.__MAPNG_QUAY_DEBUG === 'function') globalThis.__MAPNG_QUAY_DEBUG(runs);
    const mesh = buildQuayWallMesh(runs, PLAZA_MATERIAL('flagstone'), plazaTileM('flagstone'));
    if (mesh) {
      sidewalks.meshes.push(mesh);
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Quay walls: ${runs.length} run(s), ${runs.reduce((s, r) => s + (r.stations.length - 1) * 2, 0)} m, at the water's edge in built-up ground.`);
    }
  }
  // (a world point inside a mapped water area: nothing stands there. A memorial or a block mapped in a basin by
  // mistake, or a test point, stood in the water)
  const inMappedWater = (() => {
    const rings = (exportTerrainData.osmFeatures || []).filter((f) => f.type === 'water' && f.geometry?.length > 3 && f.geometry[0].lat === f.geometry[f.geometry.length - 1].lat && f.geometry[0].lng === f.geometry[f.geometry.length - 1].lng)
      .map((f) => { const r = f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)); let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity; for (const [x, y] of r) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return { r, x0, x1, y0, y1 }; });
    return (x, y) => rings.some(({ r, x0, x1, y0, y1 }) => { if (x < x0 || x > x1 || y < y0 || y > y1) return false; let k = false; for (let a2 = 0, b = r.length - 1; a2 < r.length; b = a2++) if (((r[a2][1] > y) !== (r[b][1] > y)) && (x < ((r[b][0] - r[a2][0]) * (y - r[a2][1])) / (r[b][1] - r[a2][1]) + r[a2][0])) k = !k; return k; });
  })();
  await furniturePart('monuments');
  // obelisks, steles and memorial stones the game has no model for: built (monuments.js); on the ground, not on a
  // drawn road nor inside a building (a memorial stone mapped inside a church)
  if (built('statues') && Array.isArray(sidewalks.meshes)) {
    const toWm = (p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0);
    const halls = (exportTerrainData.osmFeatures || []).filter((f) => f.type === 'building' && f.geometry?.length > 3).map((f) => f.geometry.map(toWm));
    const inHall = (x, y) => halls.some((r) => { let k = false; for (let a = 0, b = r.length - 1; a < r.length; b = a++) if (((r[a][1] > y) !== (r[b][1] > y)) && (x < ((r[b][0] - r[a][0]) * (y - r[a][1])) / (r[b][1] - r[a][1]) + r[a][0])) k = !k; return k; });
    const cwIndex = buildCarriagewayIndex(groundCarriageways);
    const items = []; const skipped = { road: 0, building: 0, water: 0 };
    for (const f of exportTerrainData.osmFeatures || []) {
      const kind = monumentKind(f.tags); if (!kind || !f.geometry?.length) continue;
      const g = f.geometry.length > 2 ? f.geometry.slice(0, f.geometry.length - 1) : f.geometry;
      const [x, y] = toWm({ lat: g.reduce((a, p) => a + p.lat, 0) / g.length, lng: g.reduce((a, p) => a + p.lng, 0) / g.length });
      if (isOnOtherCarriageway(cwIndex, x, y, 0, () => false)) { skipped.road++; continue; }
      if (inHall(x, y)) { skipped.building++; continue; }
      if (inMappedWater(x, y)) { skipped.water++; continue; }
      const yaw = ((Number.parseInt(String(f.id).replace(/\D/g, '').slice(-6), 10) || 0) * 2.39996) % (Math.PI / 2);
      items.push({ x, y, z: getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize), kind, height: monumentHeight(kind, f.tags), yaw });
    }
    if (items.length) {
      const res = buildMonumentMeshes(items);
      appendAll(sidewalks.meshes, res.meshes);
      const by = {}; for (const m of items) by[m.kind] = (by[m.kind] || 0) + 1;
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Monuments: ${Object.entries(by).map(([k, n]) => `${n} ${k}`).join(', ')} built${skipped.road || skipped.building || skipped.water ? `; left out: ${skipped.road} on drawn roads, ${skipped.building} inside buildings, ${skipped.water} in water` : ''}.`);
    }
  }
  // mini roundabouts: the white, low-domed centre on their junction node (miniRoundabouts.js), on the road's surface
  if (Array.isArray(sidewalks.meshes)) {
    const minis = (exportTerrainData.osmFeatures || []).filter((f) => f.type === 'mini_roundabout' && f.geometry?.length);
    if (minis.length) {
      const items = minis.map((f) => {
        const [x, y] = geoToWorldPoint(f.geometry[0].lat, f.geometry[0].lng, exportTerrainData, squareSize, 0);
        return { x, y, z: getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize), diameter: miniRoundaboutDiameter(f.tags) };
      });
      const res = buildMiniRoundaboutMeshes(items);
      appendAll(sidewalks.meshes, res.meshes);
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Mini roundabouts: ${res.count} painted, domed centre(s) built (${items.map((m) => `${m.diameter} m`).join(', ')}), ${res.triangles} triangles.`);
    } else console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Mini roundabouts: none mapped.`);
  }
  // level-crossing barriers (planned with the railways), arms raised
  if (Array.isArray(sidewalks.meshes) && railways?.barriers?.length) {
    const res = buildLevelCrossingMeshes(railways.barriers);
    appendAll(sidewalks.meshes, res.meshes);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Level crossings: ${res.count} barrier(s) in the sidewalk tiles, ${res.triangles} triangles.`);
  }
  // steps (highway=steps): a concrete flight on the finished ground (stepFlights.js); none on a bridge, in a tunnel or
  // indoors (no deck or bore to stand them on here)
  if (Array.isArray(sidewalks.meshes) && includeRoads) {
    const stepFeatures = (exportTerrainData.osmFeatures || []).filter((f) => f.type === 'road' && f.tags?.highway === 'steps' && f.geometry?.length >= 2);
    const usable = stepFeatures.filter((f) => !isBridgeRoad(f.tags) && !(f.tags.tunnel && f.tags.tunnel !== 'no') && f.tags.indoor !== 'yes' && !String(f.tags.level || '').startsWith('-') && f.tags.area !== 'yes');
    if (usable.length) {
      const ways = usable.map((f) => ({ nodes: f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)), width: stepWidth(f.tags) }));
      const flights = planStepFlights(ways, (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize));
      const res = buildStepFlightMeshes(flights);
      appendAll(sidewalks.meshes, res.meshes);
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Steps: ${res.count} of ${stepFeatures.length} flight(s) built (${res.treads} tread(s), ${flights.filter((f) => f.flat).length} on flat ground as a raised strip, ${(flights.reduce((a, f) => a + f.rise, 0)).toFixed(1)} m of rise in all); ${stepFeatures.length - usable.length} on a bridge, in a tunnel or indoors left out; ${usable.length - res.count} shorter than 1 m left out; ${res.triangles} triangles.`);
    } else console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Steps: ${stepFeatures.length ? `${stepFeatures.length} mapped, all on bridges, in tunnels or indoors: none built` : 'none mapped'}.`);
  }
  const sidewalkTileDaes = [];
  for (const t of await generateSidewalkTileDAEs(sidewalks.meshes, buildingTileSize(worldSize))) {
    const name = `${base}/map_assets/custom_assets/sidewalks/sidewalks_${t.key}.dae`;
    zip.file(name, await toZipBinary(t.data));
    zipCompressor?.add(zip.files[name]);
    sidewalkTileDaes.push({ key: t.key, origin: t.origin });
  }
  const sidewalksDae = sidewalkTileDaes.length > 0;
  await furniturePart('signs');
  // signs off the drawn roads (onto the verge, the sidewalk or the median)
  // and on the finished ground (settleSigns)
  // (signs switched off in What to build: no speed signs placed along the roads either)
  const settled = settleSigns([...(built('signs') ? buildRoadSignProps(exportTerrainData, squareSize, {
    style: getMarkingStyle(exportTerrainData.roadRules),
  }).props : []), ...calming.signs, ...curveWarnings.props], {
    index: buildCarriagewayIndex(groundCarriageways),
    groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
  });
  const plateOf = new Map(Object.values(US_SIGN_SHAPES).filter((v) => v.post).map((v) => [v.shapeFile, v]));
  const signObjects = settled.signs.flatMap((sign, i) => {
    const plate = plateOf.get(sign.shape);
    const base = sign.position.map((v) => roundTo(v, 3));
    const obj = {
      __parent: 'signs',
      class: 'TSStatic',
      name: `sign_${String(sign.kind).replace(/[^A-Za-z0-9_]/g, "_")}_${i}`,
      persistentId: generatePersistentId(),
      position: plate ? [base[0], base[1], roundTo(base[2] + plate.plateZ, 3)] : base,
      rotationMatrix: rotationMatrixFromYaw(sign.yaw),
      shapeName: sign.shape,
      useInstanceRenderData: true,
    };
    // (a bare plate on its post)
    return plate ? [obj, { ...obj, name: `sign_post_${i}`, persistentId: generatePersistentId(), position: base, shapeName: PROP_SHAPES[plate.post].shapeFile }] : [obj];
  });
  if (settled.moved || settled.dropped) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Signs: ${settled.moved} moved off the road, ${settled.dropped} left out (no ground beside it).`);
  const trafficSignalObjects = buildTrafficSignalObjects(signalProps);
  const streetFurnitureObjects = buildStreetFurnitureObjects(exportTerrainData, squareSize, biome, {
    carriageways: groundCarriageways,
    deckCarriageways: includeBridges ? deckRoadsForLamps(decalRoads.carriageways || [], groundCarriageways) : [],
    deckParts: includeBridges ? bridgeDecks.flatMap((d) => d.parts) : [],
    props: streetProps,
    footpaths: decalRoads.footpaths || [],
    underDeck,
    deckAt: sidewalks.deckAt,
    seaZ: -(Number(exportTerrainData.minHeight) || 0) + (Number(seaLevelOffset) || 0),
    roadLamps: built('lamps'),
  });
  // (none in background areas: lamps along a road that runs on into them)
  keepOutOfBackground(streetFurnitureObjects);
  await furniturePart('lights');
  // floodlights over the sports fields and racetracks
  const sportsLights = sportsLightObjects(buildingReport.stats?.lightPlan, terrainGroundAt(exportTerrainData, squareSize));
  appendAll(streetFurnitureObjects, sportsLights.objects);
  // hotels' signs and flags, cafés' signs (beamngBuildings.js useDetails)
  (buildingReport.stats?.props || []).forEach((p, i) => {
    const shape = PROP_SHAPES[p.shape];
    if (!shape) return;
    streetFurnitureObjects.push({
      __parent: 'street_furniture', class: 'TSStatic', name: `building_${p.shape}_${i + 1}`, persistentId: generatePersistentId(),
      position: [roundTo(p.x, 3), roundTo(p.y, 3), roundTo(p.z, 3)],
      rotationMatrix: rotationMatrixFromYaw(p.yaw + (shape.yawOffset ?? 0)),
      ...(p.scale ? { scale: p.scale.map((v) => roundTo(v * (shape.scale ?? 1), 4)) } : shape.scale ? { scale: [shape.scale, shape.scale, shape.scale] } : {}),
      shapeName: shape.shapeFile, useInstanceRenderData: true,
    });
  });
  await furniturePart('boats');
  // a few boats moored at the piers and in the marinas (services/boats.js)
  if (includeRoads) {
    const toW = (p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0);
    const feats = exportTerrainData.osmFeatures || [];
    const deckLines = buildDeckPaths(exportTerrainData, squareSize);
    const roadIndex = buildCarriagewayIndex([...groundCarriageways, ...deckLines.map((d, i) => ({ owner: `deck_${i}`, half: d.half, nodes: d.nodes }))]);
    const bldRings = feats.filter((f) => f.type === 'building' && f.geometry?.length > 2).map((f) => f.geometry.map(toW));
    const inBld = (x, y) => bldRings.some((r) => { let k = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (((r[i][1] > y) !== (r[j][1] > y)) && (x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0])) k = !k; return k; });
    const seaZ = -(Number(exportTerrainData.minHeight) || 0) + (Number(seaLevelOffset) || 0);
    const boats = placeBoats({
      piers: feats.filter((f) => f.type === 'pier' && f.geometry?.length > 1).map((f) => ({
        nodes: f.geometry.map(toW), half: (Number.parseFloat(f.tags?.width) > 0 ? Math.min(12, Number.parseFloat(f.tags.width)) : 2.4) / 2,
      })),
      marinas: feats.filter((f) => (f.tags?.leisure === 'marina' || f.tags?.water === 'harbour') && f.geometry?.length > 3).map((f) => f.geometry.map(toW)),
      groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
      seaZ,
      blocked: (x, y) => carriagewaysAt(roadIndex, x, y, 0.5).length > 0 || underDeck(x, y, seaZ - 2, seaZ + 6) || inBld(x, y),
    });
    boats.forEach((b, i) => {
      streetFurnitureObjects.push({
        __parent: 'street_furniture', class: 'TSStatic', name: `boat_${i + 1}`, persistentId: generatePersistentId(),
        position: [roundTo(b.x, 3), roundTo(b.y, 3), roundTo(b.z, 3)],
        rotationMatrix: rotationMatrixFromYaw(b.yaw),
        shapeName: PROP_SHAPES[b.shape].shapeFile, collisionType: 'Collision Mesh', useInstanceRenderData: true,
      });
    });
    if (boats.length) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Boats: ${boats.length} moored at piers and in marinas.`);
  }
  buildingReport.sportsLights = sportsLights.counts;
  buildingReport.sportsGlows = sportsLights.glows;
  // OSM bollards as stock bollards (services/bollards.js), not on drawn roads.
  const bollardPlacement = placeBollards({
    features: exportTerrainData.osmFeatures || [],
    toWorld: (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0),
    heightAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
    onDrawnRoad: (() => {
      const index = buildCarriagewayIndex(groundCarriageways);
      return (x, y) => isOnOtherCarriageway(index, x, y, 0, () => false);
    })(),
    isBlocked: (x, y, z) => underDeck(x, y, z, z + 2) || inMappedWater(x, y),
  });
  bollardPlacement.bollards.forEach((b, i) => streetFurnitureObjects.push({
    __parent: 'street_furniture',
    class: 'TSStatic',
    name: `bollard_${i}`,
    persistentId: generatePersistentId(),
    position: b.position.map((v) => roundTo(v, 3)),
    rotationMatrix: rotationMatrixFromYaw(b.yaw),
    shapeName: b.shape,
    useInstanceRenderData: true,
  }));
  if (bollardPlacement.bollards.length || bollardPlacement.skipped.onRoad) {
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Bollards: ${bollardPlacement.bollards.length} placed, ${bollardPlacement.skipped.onRoad} on drawn roads left out.`);
  }
  const { objects: fuelStationObjects, facilities: fuelStationFacilities } =
    buildFuelStations(exportTerrainData, squareSize);
  const usesEastCoastFenceMaterials = barrierFolderItems.some((obj) => (
    String(obj?.shapeName || '').toLowerCase().includes('eca_bld_wood_fence_a.dae')
  ));

  // (the trees follow the land cover read while generating; an old terrain reads it now)
  const coverNote = exportTerrainData.landCover?.grid ? ' where the land cover (ESA WorldCover) has them' : exportTerrainData.landCover === null ? '' : ' (reading the land cover, ESA WorldCover)';
  const plants = [includeTrees && `trees and bushes${coverNote}`, includeRocks && 'rocks'].filter(Boolean).join(', ');
  beginStep('vegetation', plants ? `Planting ${plants}, ground cover and props…` : 'Placing ground cover and props…');
  await yield_();
  // (the browser gets the thread back every ~50 ms: a heavily wooded 8 km
  // map planted for minutes in one go, and Chrome offered to kill the page)
  let lastYield = performance.now();
  const tick = async () => {
    if (performance.now() - lastYield < 50) return;
    await yield_();
    lastYield = performance.now();
  };
  const vegT0 = performance.now();
  // what grows around here, as recorded (treeSpecies.js): an option when
  // given (tests, cached test levels), else read with the terrain at
  // Generate (attachTreeSpecies); null when offline or too few records (the
  // climate rule then)
  const treeMix = includeTrees
    ? (requestedTreeMix !== undefined ? requestedTreeMix : (exportTerrainData.treeSpeciesMix ?? terrainData.treeSpeciesMix ?? null))
    : null;
  if (includeTrees) {
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Tree species: ${treeMix
      ? `${Object.entries(treeMix.shares).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(', ')} (from ${treeMix.records} tree records nearby)`
      : 'no local records, the regional climate rule decides'}.`);
  }
  const forestPlacements = (includeTrees || includeRocks)
    ? await buildForestPlacements(exportTerrainData, squareSize, {
      includeTrees, includeRocks, treeMix, forestDensity, treeKindsOff: options?.treeKindsOff, treeSwaps: options?.treeSwaps, treeModelsOff: options?.treeModelsOff,
      // (below the sea plane or a lake's water: left out, but for a sparse few seen from a road)
      water: (() => {
        const seaZ = -(Number(exportTerrainData.minHeight) || 0) + (Number(seaLevelOffset) || 0);
        const tiles = lakePlan?.tiles || [];
        const CELL = 64; const grid = new Map();
        tiles.forEach((t, i) => {
          for (let gx = Math.floor((t.cx - t.sx / 2) / CELL); gx <= Math.floor((t.cx + t.sx / 2) / CELL); gx++) {
            for (let gy = Math.floor((t.cy - t.sy / 2) / CELL); gy <= Math.floor((t.cy + t.sy / 2) / CELL); gy++) {
              const k = `${gx},${gy}`; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i);
            }
          }
        });
        const roadNear = buildClearanceIndex(groundCarriageways.map((cw) => ({ points: cw.nodes, half: cw.half })));
        return {
          underWater: (x, y, z) => {
            if (includeWater !== false && z < seaZ) return true;
            for (const i of grid.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) || []) {
              const t = tiles[i];
              if (Math.abs(x - t.cx) <= t.sx / 2 && Math.abs(y - t.cy) <= t.sy / 2 && z < t.z) return true;
            }
            return false;
          },
          nearRoad: (x, y) => roadNear(x, y, UNDERWATER_ROAD_M),
        };
      })(),
    }, biome, tick)
    : new Map();
  // (where a slow planting step spends its time, in the report's console log)
  const vegLap = (what) => console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Vegetation timing: ${what} at ${((performance.now() - vegT0) / 1000).toFixed(1)} s.`);
  vegLap(`${[...forestPlacements.values()].reduce((n, l) => n + l.length, 0)} placements chosen`);
  // Trees, bushes and rocks keep off the roads and sidewalks (OSM woods and
  // scrub are often drawn right over the roads through them) and out from
  // under bridge decks.
  const clearOf = buildClearanceIndex([
    ...groundWithRings.map((cw) => ({ points: cw.nodes, half: cw.half })),
    ...(decalRoads.pedestrianStreets || []).map((way) => ({ points: way.nodes, half: way.half })),
    ...[...sidewalks.runs, ...(sidewalks.walkRuns || [])].map((run) => ({ points: run.points, half: run.width })),
    // nor on a railway's track bed and its ditches (railTrack.js)
    ...(railways?.lines || []),
    // nothing under a gallery's roof (its road, the walkway, the bank up to the roof)
    ...(decalRoads.tunnels?.tunnels || []).filter((t) => t.kind === 'gallery')
      .map((t) => ({ points: t.line.map((p) => [p.x, p.y]), half: galleryRoofHalf(t) })),
    // (nor under an arcade's: the gallery stretches of a bored tunnel. Trees stood through the D 902's roof)
    ...(decalRoads.tunnels?.tunnels || []).flatMap((t) => (t.arcades || [])
      .map((a) => ({ points: t.line.slice(a.i, a.j + 1).map((p) => [p.x, p.y]), half: galleryRoofHalf(t) }))),
  ]);
  // Rows filling mapped areas (services/areaRows.js), as forest items: a vineyard's vine rows along its longest
  // side; a solar farm's panel rows east-west, their faces to the equator. Kept off roads and decks with the trees
  // below. A solar area on a roof (mapped so, or lying inside a building's outline) is the building's, not a field.
  {
    const toW = (p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0);
    const feats = exportTerrainData.osmFeatures || [];
    const bRings = feats.filter((f) => f.type === 'building' && f.geometry?.length > 2).map((f) => f.geometry.map(toW));
    const inRing = (x, y, r) => { let k = false; for (let a = 0, b = r.length - 1; a < r.length; b = a++) if (((r[a][1] > y) !== (r[b][1] > y)) && (x < ((r[b][0] - r[a][0]) * (y - r[a][1])) / (r[b][1] - r[a][1]) + r[a][0])) k = !k; return k; };
    const closed = (g) => g?.length > 3 && g[0].lat === g[g.length - 1].lat && g[0].lng === g[g.length - 1].lng;
    const rowsCounts = { vine: 0, solar: 0, fields: 0 };
    const addRows = (type, pieces, lift = 0) => {
      if (!pieces.length) return;
      if (!forestPlacements.has(type)) forestPlacements.set(type, []);
      const list = forestPlacements.get(type);
      for (const pc of pieces) {
        if (list.length >= exportState.caps.forestPerType) break;
        const z = getTerrainHeightAtWorldXY(pc.x, pc.y, exportTerrainData, squareSize);
        list.push({ ctxid: 0, pos: [roundTo(pc.x, 3), roundTo(pc.y, 3), roundTo(z + lift, 3)], rotationMatrix: rotationMatrixFromYaw(pc.yaw), scale: 1, type });
      }
    };
    for (const f of feats) {
      const tg = f.tags || {};
      if (!closed(f.geometry)) continue;
      const vine = tg.landuse === 'vineyard' && built('vineyards');
      const solar = tg.power === 'generator' && tg['generator:source'] === 'solar' && built('solarFarms')
        && !['roof', 'rooftop'].includes(tg.location) && tg['generator:place'] !== 'roof';
      if (!vine && !solar) continue;
      const ring = f.geometry.map(toW); const holes = (f.holes || []).map((h) => h.map(toW));
      const cx = ring.reduce((s, q) => s + q[0], 0) / ring.length; const cy = ring.reduce((s, q) => s + q[1], 0) / ring.length;
      if (solar && bRings.some((r) => inRing(cx, cy, r))) continue;
      rowsCounts.fields += 1;
      if (vine) {
        const pieces = fillRows(ring, { holes, length: part('PROP_ITEMS.mapng_prop_vine_row').length, pitch: 3, margin: 1.5, cap: exportState.caps.forestPerType });
        addRows('mapng_prop_vine_row', pieces); rowsCounts.vine += pieces.length;
      } else {
        // (the panels' working face is the model's +y: turned to the south in the north, to the north in the south)
        const yaw = center.lat >= 0 ? Math.PI : 0;
        const pieces = fillRows(ring, { holes, length: part('PROP_ITEMS.mapng_prop_solar_row').length, pitch: 7, margin: 2, angle: 0, cap: exportState.caps.forestPerType }).map((pc) => ({ ...pc, yaw }));
        addRows('mapng_prop_solar_row', pieces); rowsCounts.solar += pieces.length;
      }
    }
    if (rowsCounts.fields) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Rows in mapped fields: ${rowsCounts.vine} vine row piece(s), ${rowsCounts.solar} solar panel row(s), in ${rowsCounts.fields} field(s).`);
    forestPlacements.fieldRows = rowsCounts;

    // A substation's yard (power=substation): its transformers and busbar supports in rows along the yard, a lightning
    // mast at every 2,500 m², a small yard a single ground transformer. TSStatics, a few per yard.
    if (built('substations')) {
      const parts = { tr: part('SUBSTATION.transformer'), sup: part('SUBSTATION.support'), lm: part('SUBSTATION.lightning'), small: part('SUBSTATION.small') };
      let yards = 0; let pieces = 0;
      const ringArea = (r) => { let s = 0; for (let a = 0, b = r.length - 1; a < r.length; b = a++) s += (r[b][0] + r[a][0]) * (r[b][1] - r[a][1]); return Math.abs(s) / 2; };
      for (const f of feats) {
        const tg = f.tags || {};
        if (tg.power !== 'substation' || !closed(f.geometry) || tg.location === 'indoor' || tg.substation === 'minor_distribution' && tg.building) continue;
        const ring = f.geometry.map(toW); const A = ringArea(ring);
        const cx = ring.reduce((s, q) => s + q[0], 0) / ring.length; const cy = ring.reduce((s, q) => s + q[1], 0) / ring.length;
        if (bRings.some((r) => inRing(cx, cy, r))) continue;   // (a substation in a building: the building)
        const place = (pp, x, y, yaw, k) => {
          const z = getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize);
          if (bgAtWorld(x, y) || bRings.some((r) => inRing(x, y, r))) return;
          streetFurnitureObjects.push({ __parent: 'street_furniture', class: 'TSStatic', name: `substation_${yards}_${k}`, persistentId: generatePersistentId(), position: [roundTo(x, 3), roundTo(y, 3), roundTo(z, 3)], rotationMatrix: rotationMatrixFromYaw(yaw), shapeName: pp.shapeFile, useInstanceRenderData: true });
          pieces += 1;
        };
        yards += 1;
        if (A < 300) { if (inRing(cx, cy, ring)) place(parts.small, cx, cy, rowDirection(ring), 0); continue; }
        const rows = fillRows(ring, { length: 9, pitch: 13, margin: 4, cap: 160 });
        rows.forEach((pc, k) => place(k % 6 === 0 ? parts.tr : parts.sup, pc.x, pc.y, pc.yaw + (k % 6 === 0 ? 0 : Math.PI / 2), k));
        const masts = Math.floor(A / 2500);
        for (let m = 0; m < masts && m < rows.length; m++) { const pc = rows[Math.floor(((m + 0.5) * rows.length) / Math.max(1, masts))]; if (pc) place(parts.lm, pc.x + 3, pc.y + 3, 0, `m${m}`); }
      }
      if (yards) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Substations: ${yards} yard(s), ${pieces} piece(s) of switchgear.`);
      streetFurnitureObjects.substations = { yards, pieces };
    }
  }
  let vegetationCleared = 0;
  for (const [type, list] of forestPlacements) {
    const margin = (treeItemHeight(type) ?? 10) < 4 ? VEGETATION_CLEAR_LOW_M : VEGETATION_CLEAR_TREE_M;
    // (a tree's own height under a deck: a 20 m tree under a 15 m deck grew
    // up through its road)
    const reach = Math.max(12, (treeItemHeight(type) ?? 10) + 1);
    const kept = [];
    for (let i = 0; i < list.length; i++) {
      if ((i & 4095) === 0) await tick();
      const { pos: [x, y, z] } = list[i];
      if (!clearOf(x, y, margin) && !underDeck(x, y, z, z + reach) && !bgAtWorld(x, y)) kept.push(list[i]);
    }
    vegetationCleared += list.length - kept.length;
    if (kept.length) forestPlacements.set(type, kept);
    else forestPlacements.delete(type);
  }
  if (vegetationCleared) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Vegetation: ${vegetationCleared} placement(s) kept off roads, sidewalks and bridges.`);
  // Hydrants and bins (mapped + generated) as Forest items: instanced and
  // cheap, and their orientation does not matter.
  const propHalf = (terrainData.width * squareSize) / 2;
  const addPropPlacement = (type, x, y, z, yaw) => {
    if (!(Math.abs(x) < propHalf && Math.abs(y) < propHalf)) return;   // (on the map only)
    if (bgAtWorld(x, y)) return;
    if (!forestPlacements.has(type)) forestPlacements.set(type, []);
    const list = forestPlacements.get(type);
    if (list.length >= exportState.caps.forestPerType) return;
    list.push({ ctxid: 0, pos: [roundTo(x, 3), roundTo(y, 3), roundTo(z, 3)], rotationMatrix: rotationMatrixFromYaw(yaw), scale: 1, type });
  };
  for (const [x, y, z] of mappedStreetProps.hydrants) addPropPlacement(PROP_HYDRANT, x, y, z, propHash(x, y) * Math.PI * 2);
  for (const h of streetProps.hydrants) addPropPlacement(PROP_HYDRANT, h.x, h.y, h.z, h.yaw);
  const binType = (x, y) => PROP_BINS[Math.floor(propHash(x.toFixed(1), y.toFixed(1), 'bin') * PROP_BINS.length)];
  for (const [x, y, z] of mappedStreetProps.bins) addPropPlacement(binType(x, y), x, y, z, propHash(x, y) * Math.PI * 2);
  for (const b of streetProps.bins) addPropPlacement(binType(b.x, b.y), b.x, b.y, b.z, b.yaw);
  vegLap('kept off roads, props added');
  // a chunk: trees and props only in its core (and moved with the seam blend's ground)
  if (exportState.chunkOwns) {
    let dropped = 0;
    for (const [type, list] of forestPlacements) {
      const keep = list.filter((it) => exportState.chunkOwns(it.pos[0], it.pos[1]));
      if (exportState.chunkZAdjust) for (const it of keep) it.pos = [it.pos[0], it.pos[1], roundTo(it.pos[2] + exportState.chunkZAdjust(it.pos[0], it.pos[1], it.pos[2]), 3)];
      dropped += list.length - keep.length; forestPlacements.set(type, keep);
    }
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: ${dropped} tree(s) and prop(s) outside its core left out.`);
  }
  // a shaped level: trees and props only on the footprint (no ground outside it)
  if (footprint) {
    const N = footprint.size; let dropped = 0;
    for (const [type, list] of forestPlacements) {
      const keep = list.filter((it) => {
        const x = Math.floor(it.pos[0] / squareSize + N / 2); const y = N - 1 - Math.floor(it.pos[1] / squareSize + N / 2);
        return x >= 0 && y >= 0 && x < N && y < N && inFootprint(footprint.rows, x, y);
      });
      dropped += list.length - keep.length; forestPlacements.set(type, keep);
    }
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Shape: ${dropped} tree(s) and prop(s) outside the footprint left out.`);
  }
  {
    // (what the vegetation step planted, by item type, most first: the export log names every step's result)
    const counts = [...forestPlacements].map(([type, list]) => [type, list.length]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    const total = counts.reduce((s, [, n]) => s + n, 0);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Vegetation: ${total} tree(s), bush(es) and prop(s) of ${counts.length} type(s)${counts.length ? `: ${counts.slice(0, 25).map(([t, n]) => `${n} ${t}`).join(', ')}${counts.length > 25 ? `, and ${counts.length - 25} more type(s)` : ''}` : ''}.`);
  }
  const forestFiles = serializeForestFiles(forestPlacements);
  vegLap('forest files written');
  // (grass and ground cover switched off in What to build: none)
  const groundCoverObjects = built('groundCover') && !groundAsModels ? buildGroundCoverObjects(exportTerrainData, squareSize, includeTrees, biome) : [];
  if (groundAsModels && built('groundCover')) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Ground cover: skipped (the ground is models; ground cover grows on TerrainBlock layers only).`);
  const managedForestItemData = cloneManagedItemData(Array.from(forestPlacements.keys()), biome);
  vegLap('ground cover and item data done');

  beginStep('assets', 'Loading bundled assets (MapNG flag, reflection cubemap)…');
  await yield_();
  let mapngFlagFiles = [];
  try {
    mapngFlagFiles = await loadMapngFlagAsset();
  } catch (error) {
    console.warn('Failed to load MapNG flag asset, skipping:', error);
  }
  const mapngFlagPosition = findHighestTerrainPoint(exportTerrainData, squareSize);

  // Universal reflection cubemap. Bundled so reflections work without relying
  // on another level's cubemap datablock being globally registered. Falls back
  // to the biome's official cubemap name if the asset can't be loaded.
  let cubemapFiles = [];
  try {
    cubemapFiles = await loadMapngCubemapAsset();
  } catch (error) {
    console.warn('Failed to load universal cubemap asset, falling back to biome cubemap:', error);
  }
  const useUniversalCubemap = cubemapFiles.length > 0;

  beginStep('zip', `Assembling the level files (levels/${levelName}/…)…`);
  await yield_();


  // Explicit directory entries so BeamNG's FS:directoryExists() works correctly
  zip.folder('levels');
  zip.folder(base);
  zip.folder(`${base}/art`);
  zip.folder(`${base}/art/cubemaps`);
  zip.folder(`${base}/art/decals`);
  zip.folder(`${base}/bat`);
  zip.folder(`${base}/art/prefabs`);
  zip.folder(`${base}/art/terrains`);
  zip.folder(`${base}/main`);
  zip.folder(`${base}/main/MissionGroup`);
  zip.folder(`${base}/main/MissionGroup/sky_and_sun`);
  zip.folder(`${base}/main/MissionGroup/level_objects`);
  zip.folder(`${base}/main/MissionGroup/AIWaypointsGroup`);
  zip.folder(`${base}/main/MissionGroup/AIDecalWaypointsGroup`);
  zip.folder(`${base}/main/MissionGroup/PlayerDropPoints`);
  zip.folder(`${base}/main/MissionGroup/CameraBookmarks`);
  zip.folder(`${base}/main/MissionGroup/Water`);
  if (barrierFolderItems.length > 0) {
    zip.folder(`${base}/main/MissionGroup/barriers`);
  }
  if (signObjects.length > 0) {
    zip.folder(`${base}/main/MissionGroup/signs`);
  }
  if (trafficCalmingObjects.length > 0) {
    zip.folder(`${base}/main/MissionGroup/traffic_calming`);
  }
  if (carportObjects.length > 0) {
    zip.folder(`${base}/main/MissionGroup/carports`);
  }
  if (garageLightObjects.length > 0) {
    zip.folder(`${base}/main/MissionGroup/garage_lights`);
  }
  if (forestFiles.length > 0 || groundCoverObjects.length > 0) {
    zip.folder(`${base}/main/MissionGroup/vegetation`);
    zip.folder(`${base}/art/forest`);
    zip.folder(`${base}/forest`);
  }

  // ── info.json ──────────────────────────────────────────────────────────────
  const worldSizeMeters = Math.round(worldSize * 100) / 100;
  // Minimap: the satellite/PBR base color texture IS a north-up top-down image of
  // the level, so it doubles as the big-map/minimap tile (Level-Metadata.md
  // §minimap). offset = [west, north] corner = [-halfExtent, +halfExtent]; size is
  // the world extent in meters. Path is level-relative (prefixed at load time).
  const minimapHalfExtent = Math.round(halfExtent * 100) / 100;
  const minimapImageRel = groundAsModels ? GROUND_TEXTURE_REL : 'art/terrains/terrain.png';

  // Sky date (TimeOfDay-and-Level-Metadata docs): since 0.39 the sun path,
  // moon, stars and the sunset→sunrise night-light window come from
  // TimeOfDay's latitude/longitude/date. Freeroam overwrites that date with
  // info.json defaultDate (June 20 when missing), so both carry the export
  // day — the season the user is looking at.
  const exportDay = new Date();
  const skyDate = { year: exportDay.getFullYear(), month: exportDay.getMonth() + 1, day: exportDay.getDate() };
  // utcOffset: the place's own civil time on that day, daylight saving included (services/timeZone.js). Left
  // unset the engine guesses it from the longitude, an hour or two off wherever clocks do not follow the sun
  // (France, Spain, China): the level's clock and its sun disagreed. A BeamNG developer's report.
  const civilTime = await civilTimeAt(center?.lat, center?.lng, skyDate);
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Time of day: ${civilTime ? `${civilTime.zone}, UTC${civilTime.utcOffset >= 0 ? '+' : ''}${civilTime.utcOffset} on the export day` : 'no time zone found for this place; the game works the offset out from the longitude'}.`);

  // mapng.json: what made this level, so the desktop app can list MapNG
  // levels and rebuild them with a later version (its levels sidebar)
  zip.file(`${base}/mapng.json`, JSON.stringify(mapngLevelStamp({ terrainData, center, options, levelName, worldSize }), null, 1));

  // The user's spawn and quicktravel points (services/spawnPoints.js), on
  // the roads as drawn now: decks and tunnel roads at their solved heights.
  // Without points the level keeps the automatic spawn exactly as before.
  const solvedSpawnRoads = options.structureSolver === 'v2' && sg?.classes && sg?.profile?.z;
  const tunnelOwners = decalRoads.tunnels?.bySeg;
  const spawnSurfaceAt = solvedSpawnRoads
    ? (cw, x, y) => (cw.tunnel || tunnelOwners?.has?.(cw.owner) ? null : solvedHeightAt(sg, cw.owner, x, y))
    : null;
  const spawnPlan = planSpawnPoints(options.points, {
    bounds: exportTerrainData.bounds,
    // (a shaped level, tiles or a road's corridor: only where its ground is built. Tested against the box alone, a point
    // beside the road but off its corridor was exported, over ground that is not there, though the app's list said
    // "not exported")
    onGround: footprint?.keepSquare ? (x, y) => { const N = footprint.size; return !!footprint.keepSquare(Math.floor(x / squareSize + N / 2), Math.floor(y / squareSize + N / 2)); } : null,
    project: (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize),
    carriageways: decalRoads.carriageways || [],
    groundAt: terrainGroundAt(exportTerrainData, squareSize),
    leftHandTraffic: resolvedRightHandDrive,
    autoSpawn: { position: spawnPosition, rotationMatrix: spawnRotationMatrix },
    // (v2: each road as the solver drew it, decks included; tunnel roads
    // come from today's builder and keep their own heights)
    surfaceAt: spawnSurfaceAt,
  });
  if (spawnPlan.used) {
    // their photos: the base texture round each point (spawnPreview.js); a
    // point whose photo failed shows the level's preview.png
    const shots = await renderSpawnPreviews(texBlob, spawnPlan.previews, {
      worldSize,
      roads: baseTexture === 'none' ? decalRoads.carriageways : null,
    });
    const made = new Set();
    for (const { file, blob } of shots) {
      zip.file(`${base}/${file}`, blob instanceof Uint8Array ? blob : new Uint8Array(await blob.arrayBuffer()));
      made.add(file);
    }
    for (const e of spawnPlan.spawnPoints) if (e.preview !== 'preview.png' && !made.has(e.preview)) e.preview = 'preview.png';
    for (const line of spawnReportLines(spawnPlan.report)) if (line) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Points: ${line.replace(/^- /, '')}`);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Spawn and quicktravel points: ${spawnPlan.spheres.length} spawn sphere(s), ${shots.length} preview photo(s).`);
  }
  // (the camera bookmark and the in-game probes start where the car does)
  spawnPosition = spawnPlan.spheres[0].position;
  spawnRotationMatrix = spawnPlan.spheres[0].rotationMatrix;

  zip.file(`${base}/info.json`, JSON.stringify({
    authors: 'mapng',
    biome: biome?.label || biome?.id || 'mapng',
    defaultSpawnPointName: 'spawn_default',
    description: `Generated by mapng at ${lat}, ${lng}${treeMix ? `. ${TREE_MIX_CREDIT}.` : ''}`,
    features: 'Procedural OSM-driven roads, vegetation, water, and terrain.',
    previews: ['preview.png'],
    roads: 'OSM-derived roads',
    suitablefor: 'Freeroam, testing, and world-building',
    // BeamNG displays this as map dimensions in km; provide real-world meters.
    size: [worldSizeMeters, worldSizeMeters],
    // (the default first; without user points, today's single entry)
    spawnPoints: spawnPlan.spawnPoints,
    // (a chunk: the whole level's name; the merged level's info.json is the first chunk's, and the game's level list
    // showed "<name>_c0_0")
    title: previewTitle || levelDisplayName,
    supportsTraffic,
    supportsTimeOfDay: true,
    defaultDate: skyDate,
    country: resolvedCountry,
    region: getRegionForCountry(resolvedCountry, roadRules),
    roadRules: {
      rightHandDrive: resolvedRightHandDrive,
      turnOnRed: roadRules ? roadRules.turnOnRed : getTurnOnRedForCountry(resolvedCountry),
    },
    minimap: [{
      file: minimapImageRel,
      size: [worldSizeMeters, worldSizeMeters],
      offset: [-minimapHalfExtent, minimapHalfExtent],
    }],
  }, null, 2));

  // ── city.sites.json ───────────────────────────────────────────────────────
  // A valid Sites Editor file (zones / parking can be authored in the World
  // Editor), with a zone along every named road: the minimap's label names
  // the road being driven (services/roadNameZones.js).
  let roadNameZones = buildRoadNameZones(decalRoads.carriageways || []);
  // (a chunk: zones by their middle, spots by position; the merge samples the level's spots once)
  let siteSpots = parkingSpots;
  if (exportState.chunkOwns) {
    const mid = (z) => { const v = z.vertices || []; let x = 0; let y = 0; for (const q of v) { x += q[0]; y += q[1]; } return v.length ? [x / v.length, y / v.length] : (z.top?.pos || [0, 0]); };
    const zn = roadNameZones.length; roadNameZones = roadNameZones.filter((z) => { const [x, y] = mid(z); return exportState.chunkOwns(x, y); });
    const sn = parkingSpots.length; siteSpots = parkingSpots.filter((sp) => exportState.chunkOwns(sp.pos[0], sp.pos[1]));
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: sites keep ${roadNameZones.length} of ${zn} road-name zone(s) and ${siteSpots.length} of ${sn} parking spot(s) (by middle / position).`);
  }
  const parkingLines = roadType !== 'none' ? buildParkingMarkings(parkingSpots, exportTerrainData, squareSize) : [];
  if (parkingLines.length) {
    decalRoads.push({ class: 'SimGroup', name: 'parking_markings', persistentId: generatePersistentId(), __parent: 'Decal_Roads', __items: parkingLines });
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Parking: ${parkingSpots.length} spaces, ${parkingLines.length} stall lines.`);
  }
  zip.file(`${base}/city.sites.json`, JSON.stringify({
    description: 'Description of these Sites. Contains Locations and Zones.',
    dir: `/levels/${levelName}/`,
    filename: 'city.sites.json',
    locations: {},
    name: 'city.sites.json',
    // (each spot's turn the other way round: the game reads a site's
    // rotation mirrored from ours, its parked cars sat across their bays,
    // our own stall lines being drawn from ours)
    // (parked cars switched off in What to build: no spots for traffic to fill; the bays stay painted)
    parkingSpots: built('parkedCars') ? (exportState.chunkOwns ? siteSpots : sampleSiteSpots(siteSpots)).map((sp) => ({ ...sp, rot: siteRotation(sp.rot) })) : [],
    zones: roadNameZones,
  }));

  // ── map.json ───────────────────────────────────────────────────────────────
  // Navigation comes from the drivable DecalRoads; map.json carries no
  // manual segments (kept as the valid empty file official levels ship).
  zip.file(`${base}/map.json`, JSON.stringify({ segments: {} }, null, 2));

  // ── signals.json ───────────────────────────────────────────────────────────
  // Generate OSM-driven signals when available; fall back to a valid empty schema.
  // (a chunk: the signals in its core, with the controllers and sequences they use)
  if (exportState.chunkOwns && signalData?.instances) {
    const inst = signalData.instances.filter((i) => Array.isArray(i.pos) && exportState.chunkOwns(i.pos[0], i.pos[1]));
    const seqIds = new Set(inst.map((i) => i.sequenceId).filter(Boolean));
    const sequences = (signalData.sequences || []).filter((q) => seqIds.has(q.id));
    const ctlIds = new Set(inst.map((i) => i.controllerId));
    for (const q of sequences) for (const ph of q.phases || []) for (const c of ph.controllerIds || []) ctlIds.add(c);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: signals keep ${inst.length} of ${signalData.instances.length} instance(s) in its core.`);
    signalData = { ...signalData, instances: inst, sequences, controllers: (signalData.controllers || []).filter((c) => ctlIds.has(c.id)) };
  }
  zip.file(`${base}/signals.json`, JSON.stringify(signalData, null, 2));
  if (signalControllerDefinitions) {
    zip.file(`${base}/signalControllerDefinitions.json`, JSON.stringify(signalControllerDefinitions, null, 2));
  }

  // ── art/roads: the stone and brick paving decal-road materials ─────────────
  const pavingMaterials = usedPavingMaterials(decalRoads);
  // ── Mesh Roads (experimental): a MeshRoad deck under each paved ground road (services/meshRoads.js) ──
  // (after every road decal is made and the terrain is final: the decals over a deck are lifted onto it)
  let meshRoadStats = null;
  if (roadSurface === 'mesh' && decalRoads.length > 0) {
    const made = buildMeshRoads(decalRoads, terrainDrape(exportTerrainData, squareSize).drapeAt, { makeId: generatePersistentId, onStructure: structureTest(decalRoads.structureGraph) });
    meshRoadStats = made.stats;
    if (made.meshRoads.length) {
      decalRoads.push({ class: 'SimGroup', name: 'mesh_roads', persistentId: generatePersistentId(), __parent: 'Decal_Roads', __items: made.meshRoads });
      pavingMaterials[MESH_ROAD_MATERIAL] = MESH_ROAD_MATERIAL_DEF;
    }
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Mesh Roads: ${made.stats.decks} decks (${made.stats.nodes} nodes), ${made.stats.skipped} road surfaces left as decals only, ${made.stats.lifted} decals lifted onto decks.`);
  }
  if (Object.keys(pavingMaterials).length > 0) {
    zip.file(`${base}/art/roads/main.materials.json`, JSON.stringify(pavingMaterials, null, 2));
  }

  // ── art/decals + main.decals.json: turn-lane arrows ───────────────────────
  // Painted from OSM turn:lanes via the core road-markings atlas.
  const turnArrowInstances = (includeRoads
    ? generateTurnArrowDecals(exportTerrainData, squareSize, { carriageways: decalRoads.carriageways || null, stops: decalRoads.stopBars || [] })
    : [])
    // (a chunk: the arrows in its core; an instance's position is at 3, 4)
    .filter((inst) => !exportState.chunkOwns || !Array.isArray(inst) || exportState.chunkOwns(inst[3], inst[4]));
  zip.file(`${base}/art/decals/managedDecalData.json`, JSON.stringify(
    turnArrowInstances.length > 0
      ? { [ROAD_ARROW_DECAL_DATA.name]: ROAD_ARROW_DECAL_DATA }
      : {},
    null, 2,
  ));
  if (turnArrowInstances.length > 0) {
    zip.file(`${base}/art/decals/main.materials.json`, JSON.stringify({
      [ROAD_ARROW_MATERIAL.name]: ROAD_ARROW_MATERIAL,
    }, null, 2));
  }
  zip.file(`${base}/main.decals.json`, JSON.stringify({
    header: {
      name: 'DecalData File',
      comments: '// Instances format: rectIdx, size, renderPriority, position.x, position.y, position.z, normal.x, normal.y, normal.z, tangent.x, tangent.y, tangent.z, uid',
      version: 2,
    },
    instances: turnArrowInstances.length > 0
      ? { [ROAD_ARROW_DECAL_DATA.name]: turnArrowInstances }
      : {},
  }, null, 2));

  // Forest brush palette: emit one ForestBrush/ForestBrushElement per placed
  // forest item type so the World Editor Forest tool can re-paint them. Falls
  // back to an empty ForestBrushGroup when the export has no vegetation.
  const forestBrushItemNames = Object.keys(managedForestItemData);
  zip.file(`${base}/main.forestbrushes4.json`,
    forestBrushItemNames.length > 0
      ? toNDJSON(buildForestBrushItems(forestBrushItemNames))
      : toNDJSON([
          {
            class: 'SimGroup',
            name: 'ForestBrushGroup',
            persistentId: generatePersistentId(),
          },
        ])
  );

  // ── mainLevel.lua ──────────────────────────────────────────────────────────
  // Lua initialization script executed on level load. Expected by BeamNG's
  // level subsystem and the World Editor.
  const heroRoads = roadSurface === 'hero';
  // (a turned level: its angle from north, services/mapFrame.js)
  const levelTurnDeg = Number(exportTerrainData?.bounds?.angle) || 0;
  if (levelTurnDeg) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Turned level: its up is ${levelTurnDeg} degrees east of north; the sun, moon and stars turned by ${-levelTurnDeg} degrees on load (core_celestial.setNorthOffset).`);
  // (each export's script carries its own mark: a bake left by another export of a level of this name is not used)
  if (heroRoads) zip.file(`${base}/${HERO_ROADS_FILE}`, HERO_ROADS_LUA.replace('__MAPNG_BUILD__', generatePersistentId()));
  zip.file(`${base}/mainLevel.lua`, [
    '-- Auto-generated by mapng',
    'local M = {}',
    '',
    'local raAutoLoadPending = false',
    'local raAutoLoadDone = false',
    'local raAutoLoadWait = 0',
    'local raAutoLoadMaxWait = 15',
    '',
    'local function getRoadArchitectSessionPath()',
    '  if not core_levels or not getMissionFilename then return nil end',
    '  local levelName = core_levels.getLevelName(getMissionFilename())',
    '  if not levelName or levelName == "" then return nil end',
    '  return "/levels/" .. tostring(levelName) .. "/bat/roadatchitectsession.json"',
    'end',
    '',
    'local function moveRoadArchitectFolders(sessionData)',
    '  if not scenetree or not scenetree.MissionGroup then return end',
    '  local missionGroup = scenetree.MissionGroup',
    '  local roadsRoot = scenetree.findObject("roads")',
    '  if not roadsRoot then',
    '    roadsRoot = createObject("SimGroup")',
    '    roadsRoot:registerObject("roads")',
    '    missionGroup:addObject(roadsRoot)',
    '  end',
    '  local roads = (sessionData and sessionData.data and sessionData.data.roads) or {}',
    '  for i = 1, #roads do',
    '    local folder = scenetree.findObject("Road Architect - Road " .. tostring(i))',
    '    if folder then',
    '      roadsRoot:addObject(folder)',
    '    end',
    '  end',
    'end',
    '',
    'local function loadRoadArchitectSessionIfAvailable()',
    '  if raAutoLoadDone then return true end',
    '  local sessionPath = getRoadArchitectSessionPath()',
    '  if not sessionPath then return false end',
    '  if not FS or not FS.fileExists or not FS:fileExists(sessionPath) then',
    '    raAutoLoadDone = true',
    '    return true',
    '  end',
    '',
    '  local sessionData = jsonReadFile(sessionPath)',
    '  if not sessionData or not sessionData.data then',
    '    log("E", "mapng", "Road Architect session exists but could not be read: " .. tostring(sessionPath))',
    '    raAutoLoadDone = true',
    '    return true',
    '  end',
    '',
    '  if not extensions or not extensions.editor_roadArchitect or not extensions.editor_roadArchitect.onDeserialized then',
    '    return false',
    '  end',
    '',
    '  if FS and FS.directoryCreate then FS:directoryCreate("temp/") end',
    '  jsonWriteFile("temp/roadArchitect.json", sessionData, true)',
    '',
    '  local ok, err = pcall(extensions.editor_roadArchitect.onDeserialized)',
    '  if not ok then',
    '    log("E", "mapng", "Road Architect auto-load failed: " .. tostring(err))',
    '    return false',
    '  end',
    '',
    '  local okRoadMgr, roadMgr = pcall(require, "editor/tech/roadArchitect/roads")',
    '  if okRoadMgr and roadMgr and roadMgr.roads then',
    '    if scenetree and scenetree.findObject and scenetree.findObject("Road Architect - Road 1") then',
    '      raAutoLoadDone = true',
    '      return true',
    '    end',
    '    for i = 1, #roadMgr.roads do',
    '      local road = roadMgr.roads[i]',
    '      if road and road.isConformRoadToTerrain then',
    '        road.isConformRoadToTerrain[0] = true',
    '      end',
    '      if roadMgr.setDirty and road then',
    '        roadMgr.setDirty(road)',
    '      end',
    '    end',
    '    if roadMgr.computeAllRoadRenderData then',
    '      roadMgr.computeAllRoadRenderData()',
    '    end',
    '    if roadMgr.finalise and #roadMgr.roads > 0 then',
    '      pcall(roadMgr.finalise)',
    '      moveRoadArchitectFolders(sessionData)',
    '    end',
    '  end',
    '',
    '  raAutoLoadDone = true',
    '  return true',
    'end',
    '',
    '-- The engine bakes a far-away sprite for some shapes the first time a level',
    '-- loads, then draws that first copy as a solid black box until the textures',
    '-- are reloaded. Later loads read the good file. Reload once after a bake.',
    '-- (docs/known-issues.md, "Black boxes at a distance". A bake made while the',
    '-- level was still loading was already counted when this started, so it was',
    '-- never seen as new: files written since this load began count as new too.)',
    'local spriteWatch = nil',
    '-- (when this script was loaded: free-roam loads it as the level starts loading, so a sprite file written since',
    '-- then was baked by this load; the old 10-minute window took a second load soon after the first for a new bake)',
    'local scriptLoadedAt = os.time()',
    '',
    'local function spriteFiles()',
    '  if not core_levels or not getMissionFilename or not FS or not FS.findFiles then return {} end',
    '  local levelName = core_levels.getLevelName(getMissionFilename())',
    '  if not levelName or levelName == "" then return {} end',
    '  return FS:findFiles("/temp/levels/" .. tostring(levelName), "*.imposter.dds", -1, true, false) or {}',
    'end',
    '',
    'local function countSprites()',
    '  return #spriteFiles()',
    'end',
    '',
    'local function bakedJustNow()',
    '  if not FS.stat then return false end',
    '  local now = os.time()',
    '  for _, f in ipairs(spriteFiles()) do',
    '    local st = FS:stat(f)',
    '    local t = st and (st.modtime or st.createtime)',
    '    if t and t >= scriptLoadedAt - 1 and t <= now + 1 then return true end',
    '  end',
    '  return false',
    'end',
    '',
    '-- The reload is done behind the loading screen, held up for it, so it is never seen (it blinked every texture',
    '-- once in plain view: the user, 2026-11-24), on a first load only. The bake comes a fraction of a second after the',
    '-- level has loaded; the hold is let go once the reload is done, after HOLD_NOBAKE_S',
    '-- with no bake, after HOLD_MAX_S whatever happens, and when the level ends; a later bake is still reloaded.',
    'local HOLD_TAG = "mapngSprites"',
    'local HOLD_NOBAKE_S = 3',
    'local HOLD_MAX_S = 20',
    'local function releaseHold(w, why)',
    '  if w and w.holding then',
    '    w.holding = false',
    '    log("I", "mapng", "Loading screen let go: " .. tostring(why))',
    '    if core_gamestate and core_gamestate.requestExitLoadingScreen then pcall(core_gamestate.requestExitLoadingScreen, HOLD_TAG) end',
    '  end',
    'end',
    '',
    'local function watchSprites(dt)',
    '  local w = spriteWatch',
    '  if not w then return end',
    '  w.age = w.age + dt',
    '  if w.holding and w.age >= HOLD_MAX_S then releaseHold(w, "time limit") end',
    '  if w.reloadedAt then',
    '    if w.age >= w.reloadedAt + 1 then releaseHold(w, "textures reloaded"); spriteWatch = nil end',
    '    return',
    '  end',
    '  if w.age < w.nextCheck then return end',
    '  w.nextCheck = w.age + 0.5',
    '  local n = countSprites()',
    '  if n ~= w.seen then',
    '    w.seen = n',
    '    w.changedAt = w.age',
    '  end',
    '  if w.changedAt and w.age >= w.changedAt + 1.5 then',
    '    log("I", "mapng", "New shape sprites were baked: reloading textures" .. (w.holding and " behind the loading screen" or ""))',
    '    reloadTextures()',
    '    w.reloadedAt = w.age',
    '  elseif not w.changedAt then',
    '    if w.holding and w.age >= HOLD_NOBAKE_S then releaseHold(w, "no shape sprites baked") end',
    '    if w.age >= 45 then spriteWatch = nil end',
    '  end',
    'end',
    '',
    'function M.onClientStartMission()',
    // (a turned level, refs/output/rotation-plan.md: its +y points the angle east of true north, so the sun, moon and
    // stars are turned back by it, core_celestial's own north offset (the game's photo mode uses it); set back on leaving)
    ...(levelTurnDeg ? [`  if core_celestial and core_celestial.setNorthOffset then core_celestial.setNorthOffset(${-levelTurnDeg}) end`] : []),
    '  raAutoLoadPending = true',
    '  raAutoLoadWait = 0',
    '  spriteWatch = { age = 0, nextCheck = 0.5, seen = countSprites() }',
    '  if bakedJustNow() then spriteWatch.changedAt = 0 end',
    '  -- (held only on a first load, no sprites in the cache yet: a later load reads them and bakes none)',
    '  if (spriteWatch.seen == 0 or spriteWatch.changedAt) and core_gamestate and core_gamestate.requestEnterLoadingScreen then',
    '    spriteWatch.holding = pcall(core_gamestate.requestEnterLoadingScreen, HOLD_TAG)',
    '  end',
    '  loadRoadArchitectSessionIfAvailable()',
    'end',
    '',
    ...(heroRoads ? [
      '-- Road surfaces > Hero Roads (experimental): the script beside this file builds them after the level has loaded.',
      'local hero = nil',
      'local function heroRoadsScript()',
      '  if hero == nil then',
      '    hero = false',
      `    local path = "/levels/${levelName}/${HERO_ROADS_FILE}"`,
      '    if FS:fileExists(path) then',
      '      local ok, m = pcall(dofile, path)',
      '      if ok and type(m) == "table" then hero = m else log("E", "mapngHeroRoads", "the Hero Roads script did not load: " .. tostring(m)) end',
      '    end',
      '  end',
      '  return hero',
      'end',
      'M.heroRoads = heroRoadsScript',
      '',
    ] : []),
    'function M.onUpdate(dtReal)',
    ...(heroRoads ? ['  do local h = heroRoadsScript(); if h then h.onUpdate() end end'] : []),
    '  watchSprites(tonumber(dtReal) or 0)',
    '  if not raAutoLoadPending or raAutoLoadDone then return end',
    '  raAutoLoadWait = raAutoLoadWait + (tonumber(dtReal) or 0)',
    '  if loadRoadArchitectSessionIfAvailable() then',
    '    raAutoLoadPending = false',
    '    return',
    '  end',
    '  if raAutoLoadWait >= raAutoLoadMaxWait then',
    '    raAutoLoadPending = false',
    '  end',
    'end',
    '',
    '-- The game keeps this script loaded when the map changes, and the next map',
    '-- would run our copy instead of its own.',
    'function M.onClientEndMission()',
    ...(levelTurnDeg ? ['  if core_celestial and core_celestial.setNorthOffset then core_celestial.setNorthOffset(0) end'] : []),
    ...(heroRoads ? ['  if hero then hero.remove() end'] : []),
    '  releaseHold(spriteWatch, "level ended")',
    '  spriteWatch = nil',
    '  extensions.unload("mainLevel")',
    'end',
    '',
    'function M.onSerialize()',
    '  return {}',
    'end',
    '',
    'function M.onDeserialized(data)',
    'end',
    '',
    'return M',
  ].join('\n') + '\n');


  const previewData = await toZipBinary(previewBlob);
  const terrainBinaryData = await toZipBinary(terBlob);
  const terrainHeightmapData = await toZipBinary(heightmapBlob);
  const osmDaeData = await toZipBinary(osmDaeBlob);
  if (bridgeDaes.length > 0) {
    zip.folder(`${base}/map_assets/custom_assets/bridges`);
    for (const { key, data, deckData, extras } of bridgeDaes) {
      if (data) zip.file(`${base}/map_assets/custom_assets/bridges/bridge_${key}.dae`, await toZipBinary(data));
      if (deckData) zip.file(`${base}/map_assets/custom_assets/bridges/bridge_${key}_deck.dae`, await toZipBinary(deckData));
      for (const e of extras || []) zip.file(`${base}/map_assets/custom_assets/bridges/bridge_${key}_${e.kind}.dae`, await toZipBinary(e.data));
    }
    zip.file(`${base}/map_assets/custom_assets/bridges/main.materials.json`, JSON.stringify(getBridgeMaterialDefs(), null, 2));
  }
  if (railways?.daes.length > 0) {
    zip.folder(`${base}/map_assets/custom_assets/railways`);
    for (const { key, data } of railways.daes) {
      zip.file(`${base}/map_assets/custom_assets/railways/track_${key}.dae`, await toZipBinary(data));
    }
    zip.file(`${base}/map_assets/custom_assets/railways/main.materials.json`, JSON.stringify(railMaterialDefs(), null, 2));
  }
  if (tunnelDaes.length > 0) {
    zip.folder(`${base}/map_assets/custom_assets/tunnels`);
    for (const { key, data } of tunnelDaes) {
      zip.file(`${base}/map_assets/custom_assets/tunnels/tunnel_${key}.dae`, await toZipBinary(data));
    }
    zip.file(`${base}/map_assets/custom_assets/tunnels/main.materials.json`, JSON.stringify(getTunnelMaterialDefs(), null, 2));
  }
  if (powerWireDaes.length > 0) {
    zip.folder(`${base}/map_assets/custom_assets/power_lines`);
    for (const { key, data } of powerWireDaes) {
      zip.file(`${base}/map_assets/custom_assets/power_lines/wires_${key}.dae`, await toZipBinary(data));
    }
    zip.file(`${base}/map_assets/custom_assets/power_lines/main.materials.json`, JSON.stringify(getPowerWireMaterialDefs(), null, 2));
  }
  const backdropDaeData = await toZipBinary(backdropDaeBlob);
  const terrainTextureData = await toZipBinary(texBlob);

  // ── preview.png ────────────────────────────────────────────────────────────
  zip.file(`${base}/preview.png`, previewData);
  previewBlob = null;

  const reportGeneratedAt = new Date();
  const processingLogSnapshot = currentStep !== null
    ? [
        ...processingLog,
        {
          step: currentStep.step,
          pct: currentStep.pct,
          durationMs: performance.now() - currentStepStartedAt,
        },
      ]
    : processingLog.slice();
  // (structure checks, for the report and returned with the zip)
  let structureChecks = null;
  try {
    structureChecks = measureStructures({
      carriageways: roadLinesFromDecals(decalRoads),
      decks: bridgeDecks,
      tunnels: tunnelList,
      groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
      grid: { heightMap: exportTerrainData.heightMap, width: exportTerrainData.width, height: exportTerrainData.height, worldSize: exportTerrainData.width * squareSize },
    });
    structureChecks.sidewalks = checkPavedGround(sidewalks.paved, (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize));
  } catch (err) {
    console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Structure checks skipped: ${err?.message || err}`);
  }
  const reportContents = buildBeamNGExportReport({
    terrainData: exportTerrainData,
    originalTerrainData: terrainData,
    center,
    options: {
      ...options,
      contentFilter: { off: contentChoice.contentOff, tags: contentChoice.excludeTags, userTags: options.excludeTags || [], removed: contentFilter.removed, byTag: contentFilter.byTag },
      baseTexture,
      includeBuildings,
      includeBackdrop,
      includeWater,
      seaLevelOffset,
      includeNativeBarriers,
      safeCaps,
      includeTrees,
      forestDensity,
      includeRocks,
      requestedPbrSource: pbrSource,
      terrainMaterialNames: pbrResult?.materialNames ?? ['DefaultMaterial'],
    },
    levelName,
    levelDisplayName,
    biome,
    squareSize,
    satelliteTexSize: terrainBaseTexSize,
    worldSize,
    exportStartedAt,
    reportGeneratedAt,
    processingLog: processingLogSnapshot,
    effectivePbrSource,
    waterObjects,
    barrierObjects,
    barrierMeshSplineGroups: barrierFolderItems.length > 0
      ? [{ groupName: 'barriers' }]
      : [],
    decalRoadCount: decalRoads.length,
    forestPlacements,
    forestFiles,
    groundCoverObjects,
    osmDaeBlob,
    backdropDaeBlob,
    backdropTextureFiles,
    backdropDiagnostics,
    mapngFlagFiles,
    didCropToSquare,
    spawnReport: spawnPlan.report,
    detail: {
      jobLog,
      buildingReport,
      buildingConflicts,
      shaping: {
        rawTerrain: !!terrainData?.raw,
        rawAreas: !!terrainData?.generationEdits?.rawAreas,
        includeBridges,
        includeTunnels,
        master: shapingOptions.terrain,
        roads: shaping.roads,
        bridges: shaping.bridges,
        overpasses: shaping.overpasses,
        tunnels: shaping.tunnels,
        extras: shapeExtras,
        plan: sg?.shaping?.stats || null,
        decksBuilt: bridgeDecks.length,
        rawDeckParts: (sg?.classes?.segments || []).filter((seg) => seg.raw && seg.kind === 'deck').length,
        tunnelsBuilt: tunnelList.length,
        tunnelsNotFitting: (decalRoads.tunnels?.skipped || []).filter((t) => t.shaping),
        composedPixels: sg?.terrain?.pixels ?? null,
        skippedPieces: sg?.terrain?.skipped ?? 0,
        sidewalkGroundPixels: sidewalks.groundPixels || 0,
        lakeBedPixels: lakePlan?.stats?.bedPixels ?? null,
        lakeDepths: lakePlan?.stats?.lakeDepths ?? null,
        seabedPixels: lakePlan?.stats?.seabedPixels ?? null,
        seabedCoarse: !!lakePlan?.stats?.seabedCoarse,
        pierAreaPixels: lakePlan?.stats?.pierAreaPixels || 0,
        underDeckBedPixels: underDeckBeds,
        levelledUnderDecks,
        lidar: lidar ? (lidar.skipped ? { skipped: lidar.skipped } : {
          dataset: lidar.dataset, nodes: lidar.nodes, bytes: lidar.bytes, points: lidar.points, datum: lidar.datum,
          bridges: lidar.result?.bridges?.length ?? 0, pinned: lidar.result?.bridges?.filter((b) => b.pinned).length ?? 0,
          stations: lidar.result?.pins?.length ?? 0,
          bridged: lidar.result?.bridges?.filter((b) => b.bridged).length ?? 0,
          partlyPinned: lidar.result?.bridges?.filter((b) => !b.pinned && b.partial > 0).length ?? 0,
          partial: (lidar.result?.bridges || []).filter((b) => !b.pinned).map((b) => `${b.wayId ?? '?'} ${b.measured}/${b.stations}`),
        }) : null,
        residual: sg?.profile?.residual || null,
      },
      bridges: decalRoads.bridges,
      structureChecks,
      bridgeDaes,
      tunnels: decalRoads.tunnels,
      railways: railways ? { stats: railways.stats, daes: railways.daes.map((d) => ({ key: d.key, triangles: d.triangles })), decals: railways.decals.length } : null,
      tunnelDaes,
      tunnelLightSpacing: tunnelGroups.lightSpacing,
      groundAtWorld: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
      decalRoads,
      sidewalks,
      streetProps,
      mappedStreetProps,
      signalData,
      signObjects,
      trafficSignalObjects,
      streetFurnitureObjects,
      fuelStationObjects,
      barrierObjects,
      calming,
      trafficCalmingObjects,
      bollardPlacement,
      curveWarnings,
      forestPlacements,
      groundCoverObjects,
      waterObjects,
      pbrResult,
    },
  });
  // The reports: export_report.md for people (no raw map data in it), and export_report.json, the one to send,
  // with every check as data and the map data the level was built from (Fine-tuning: "Include the map data", on
  // unless switched off). The export's done window and the desktop levels list save both as one zip to send.
  let reportText = reportContents;
  let mapData = null;
  if (options.bundleOsm !== false) {
    try { mapData = sourceMapData({ features: sourceOsmFeatures, terrainData, center, levelName }); } catch (err) { console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Map data not bundled:`, err?.message || err); }
  }
  if (mapData) {
    const b = terrainData?.bounds || {};
    reportText = reportText.replace(/^- Map data bundled for bug reports[^\n]*$/m, (line) => `${line}: ${mapData.count} features, ${(mapData.bytes / 1048576).toFixed(1)} MB, checksum ${mapData.checksum}, bounds N ${b.north} S ${b.south} E ${b.east} W ${b.west} (in export_report.json; its source: "OSM Request Metadata" below)`);
  }
  const reportMarkdown = reportToMarkdown(reportText);
  zip.file(`${base}/export_report.md`, reportMarkdown);
  let reportJson = null;
  try {
    reportJson = JSON.stringify(buildReportJson({ levelName, center, terrainData, osmRequest: terrainData?.osmRequestInfo, options, structureChecks, processingLog: processingLogSnapshot, reportMarkdown, jobLog, mapData }));
    zip.file(`${base}/${SOURCE_DATA_DIR}/export_report.json`, reportJson);
    if (mapData) zip.file(`${base}/${SOURCE_DATA_DIR}/LICENSE.txt`, `${MAP_DATA_LICENSE}\nThe game does not read this folder; deleting it changes nothing in the level.\n`);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Reports: export_report.md, ${SOURCE_DATA_DIR}/export_report.json (${(reportJson.length / 1048576).toFixed(1)} MB${mapData ? `, ${mapData.count} map features` : ', no map data'}).`);
  } catch (err) { console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} JSON report not written:`, err?.message || err); }
  // in-game test probes (scripts/ingame/runIngameTests.mjs)
  let ingameProbes = null;
  try {
    ingameProbes = buildIngameProbes({
      carriageways: roadLinesFromDecals(decalRoads),
      sidewalkRuns: sidewalks.runs,
      curbHeight: curbHeightM,
      underStructure: underDeck,
      inTunnel: (x, y, z, zTop) => tunnelList.length > 0 && hitsTunnel(tunnelList, x, y, z, zTop),
      spawn: spawnPosition,
      geo: { bounds: exportTerrainData.bounds, worldSize: exportTerrainData.width * squareSize },
    });
    // (a chunk: the probes in its core, lines by their middle point)
    if (exportState.chunkOwns && ingameProbes) {
      ingameProbes.probes = (ingameProbes.probes || []).filter((q) => exportState.chunkOwns(q.x, q.y));
      ingameProbes.lines = (ingameProbes.lines || []).filter((l) => { const m = l.p?.[Math.floor((l.p?.length || 0) / 2)]; return m && exportState.chunkOwns(m[0], m[1]); });
    }
    zip.file(`${base}/mapng_probes.json`, JSON.stringify(ingameProbes));
  } catch (err) {
    console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} In-game probes skipped: ${err?.message || err}`);
  }

  const terrainBinaryPath = `${base}/art/terrains/terrain.ter`;
  const terrainHeightmapPath = `${base}/art/terrains/terrain.terrainheightmap.png`;
  const terrainBinaryVirtualPath = `/levels/${levelName}/art/terrains/terrain.ter`;
  const terrainHeightmapVirtualPath = `/levels/${levelName}/art/terrains/terrain.terrainheightmap.png`;

  // ── art/terrains/terrain.ter ───────────────────────────────────────────────
  zip.file(terrainBinaryPath, terrainBinaryData);

  // ── art/terrains/terrain.terrainheightmap.png ─────────────────────────────
  // Grayscale heightmap used by BeamNG's terrain system and World Editor.
  // Export at full terrain resolution so packaged heightmap dimensions match .ter.
  zip.file(terrainHeightmapPath, terrainHeightmapData);
  heightmapBlob = null;

  // ── map_assets/custom_assets/ (OSM 3D objects and/or terrain backdrop) ──────────────────
  if (osmDaeData || buildingTileDaes.length || sidewalksDae || backdropDaeData || mapngFlagFiles.length > 0) {
    if (osmDaeData || buildingTileDaes.length) {
      zip.folder(`${base}/map_assets/custom_assets/osm_objects`);
      if (osmDaeData) zip.file(`${base}/map_assets/custom_assets/osm_objects/osm_objects.dae`, osmDaeData);
      // the buildings, one shape per tile (full + lite detail levels)
      // (the building tiles went into the zip as they were made: above, after the buildings step)
      // lit windows at night for every window band (the official map lights one)
      let facadeEmissive = null;
      try {
        const res = await fetch(`/${FACADE_EMISSIVE_FILE}`);
        if (res.ok) facadeEmissive = new Uint8Array(await res.arrayBuffer());
      } catch (_) {
        // (no app server: the official emissive map stays)
      }
      zip.file(`${base}/map_assets/custom_assets/osm_objects/main.materials.json`, JSON.stringify({
        osm_object: {
          class: 'Material',
          name: 'osm_object',
          mapTo: 'osm_object',
          annotation: 'BUILDINGS',
          Stages: [{ diffuseColor: [1, 1, 1, 1], vertColor: true }],
          translucentBlendOp: 'None',
        },
        ...getBuildingMaterialDefs({
          facadeEmissiveMap: facadeEmissive ? `/levels/${levelName}/map_assets/custom_assets/osm_objects/${FACADE_EMISSIVE_FILE}` : null,
        }),
      }, null, 2));
      if (facadeEmissive) zip.file(`${base}/map_assets/custom_assets/osm_objects/${FACADE_EMISSIVE_FILE}`, facadeEmissive);
    }
    if (sidewalksDae) {
      zip.folder(`${base}/map_assets/custom_assets/sidewalks`);
      // (one shape per tile: generateSidewalkTileDAEs)
      // (the sidewalk tiles went into the zip as they were made)
    }
    // (with the crosswalks' paint, wanted with or without sidewalks)
    if (sidewalksDae || includeRoads) zip.file(`${base}/map_assets/custom_assets/sidewalks/main.materials.json`, JSON.stringify({ ...getSidewalkMaterialDefs({ look: sidewalkLook }), ...getPlazaMaterialDefs() }, null, 2));
    if (backdropDaeData) {
      zip.folder(`${base}/map_assets/custom_assets/terrain_backdrop`);
      zip.file(`${base}/map_assets/custom_assets/terrain_backdrop/terrain_backdrop.dae`, backdropDaeData);
      if (backdropTextureFiles.length > 0) {
        zip.folder(`${base}/map_assets/custom_assets/terrain_backdrop/Textures`);
        for (const tex of backdropTextureFiles) {
          zip.file(
            `${base}/map_assets/custom_assets/terrain_backdrop/Textures/${tex.name}.${tex.ext}`,
            await toZipBinary(tex.data),
          );
        }
      }

      // Build the material library so every tile the DAE references is defined —
      // textured where available, flat ground color where the satellite failed —
      // so no tile falls back to BeamNG's "NO TEXTURE" placeholder.
      const shapeMaterials = buildBackdropMaterialDefs(levelName, backdropTextureFiles, backdropMaterialNames);
      zip.file(`${base}/map_assets/custom_assets/terrain_backdrop/main.materials.json`, JSON.stringify(shapeMaterials, null, 2));
    }
    if (mapngFlagFiles.length > 0) {
      zip.folder(`${base}/map_assets/custom_assets/mapng_flag`);
      for (const asset of mapngFlagFiles) {
        const relativePath = asset.path.startsWith('mapng/') ? asset.path.slice('mapng/'.length) : asset.path;
        if (relativePath === 'main.materials.json') {
          const materialDefs = JSON.parse(new TextDecoder().decode(asset.data));
          if (materialDefs.mapng_flag?.Stages?.[0]) {
            materialDefs.mapng_flag.class = 'Material';
            materialDefs.mapng_flag.Stages[0].colorMap = `levels/${levelName}/map_assets/custom_assets/mapng_flag/mapng_flag_d.png`;
          }
          zip.file(`${base}/map_assets/custom_assets/mapng_flag/main.materials.json`, JSON.stringify(materialDefs, null, 2));
        } else {
          zip.file(`${base}/map_assets/custom_assets/mapng_flag/${relativePath}`, asset.data);
        }
      }
    }
  }

  // Write Biome materials (which used to be in art/shapes/) to map_assets/official_assets/biome_materials/
  // because they override official names without having specific meshes.
  const biomeRuntimeDefs = getBiomeRuntimeMaterialDefs(biome);
  // The GroundCover material comes from the first asset set that has one, which
  // need not be the biome's own (West Coast USA borrows East Coast's BNGGrass),
  // so define it from the profile itself or the grass renders "not found".
  const groundCoverProfile = getGroundCoverProfile(biome);
  if (groundCoverProfile?.materialName && groundCoverProfile.materialDef && !biomeRuntimeDefs[groundCoverProfile.materialName]) {
    biomeRuntimeDefs[groundCoverProfile.materialName] = groundCoverProfile.materialDef;
  }
  // (their textures through link files, as BeamNG's Link Files page asks: not terrain materials, which do not follow links)
  const linkTextures = (defs) => linkRegistry.rewriteObjectPathsDeep(defs, { textures: true });
  zip.file(`${base}/map_assets/official_assets/biome_materials/main.materials.json`, JSON.stringify(linkTextures(biomeRuntimeDefs), null, 2));

  // Per-biome shape material defs harvested from the game install
  // (scripts/build-shape-material-library.py). Every material a placed .dae
  // binds must be defined by this export: the official level that owns the
  // shape is not loaded in-game, and undefined materials fall back to the
  // collada's embedded info, which resolves textures relative to the
  // link-mirrored shape folder (NO-TEXTURE trees). Curated runtime defs win
  // on name conflicts.
  const runtimeMaterialNames = new Set();
  for (const [key, def] of Object.entries(biomeRuntimeDefs)) {
    runtimeMaterialNames.add(key.toLowerCase());
    if (def?.mapTo) runtimeMaterialNames.add(String(def.mapTo).toLowerCase());
  }
  const shapeMaterialDefs = Object.fromEntries(
    Object.entries(await getShapeMaterialDefsForBiome(biome)).filter(([key, def]) => (
      !runtimeMaterialNames.has(key.toLowerCase())
      && !runtimeMaterialNames.has(String(def?.mapTo || '').toLowerCase())
    ))
  );
  if (Object.keys(shapeMaterialDefs).length > 0) {
    zip.file(`${base}/map_assets/official_assets/shape_materials/main.materials.json`, JSON.stringify(linkTextures(shapeMaterialDefs), null, 2));
  }

  // Sign paint materials (signs_usa atlas + metal pole). Without these the
  // linked sign meshes render as bare metal. See getSignRuntimeMaterialDefs.
  if (signObjects.length > 0) {
    zip.file(`${base}/map_assets/official_assets/signs_materials/main.materials.json`, JSON.stringify(linkTextures(getSignRuntimeMaterialDefs()), null, 2));
  }

  // Fuel station mesh materials (eca_gastation_pumps / eca_charging_station).
  // Without these the linked pump/charger meshes render untextured.
  if (fuelStationObjects.length > 0) {
    zip.file(`${base}/map_assets/official_assets/fuelstation_materials/main.materials.json`, JSON.stringify(linkTextures(getFuelStationRuntimeMaterialDefs()), null, 2));
  }

  // ── art/cubemaps/Universal_cubemap_reflection ─────────────────────────────
  // Bundled universal reflection cubemap + CubemapData/Material definition.
  if (useUniversalCubemap) {
    zip.folder(`${base}/art/cubemaps/Universal_cubemap_reflection`);
    zip.folder(`${base}/art/cubemaps/Universal_cubemap_reflection/cubemap`);
    for (const face of cubemapFiles) {
      zip.file(`${base}/art/cubemaps/Universal_cubemap_reflection/${face.path}`, face.data);
    }
    zip.file(
      `${base}/art/cubemaps/Universal_cubemap_reflection/main.materials.json`,
      JSON.stringify(buildCubemapMaterialDefs(levelName), null, 2),
    );
  }

  // ── art/terrains/terrain.png ───────────────────────────────────────────────
  // (the ground as models: the same image under its colour name, the only copy: nothing reads terrain.png then)
  zip.file(`${base}/${groundAsModels ? GROUND_TEXTURE_REL : 'art/terrains/terrain.png'}`, terrainTextureData);
  texBlob = null;

  // ── art/terrains/ PBR textures (when OSM material painting is enabled) ─────
  if (pbrResult?.textureFiles?.length) {
    for (const { path, blob } of pbrResult.textureFiles) {
      zip.file(`${base}/art/terrains/${path}`, await toZipBinary(blob));
    }
  }

  // ── art/terrains/main.materials.json ──────────────────────────────────────
  // When PBR materials are active, write all material definitions from the
  // OSM painter (DefaultMaterial satellite base + PBR overlays).
  // Otherwise, fall back to a single DefaultMaterial covering the whole terrain.
  const terrainMaterialDefs = pbrResult?.materialDefs ?? {
    DefaultMaterial: {
      class: 'TerrainMaterial',
      internalName: 'DefaultMaterial',
      diffuseMap: `levels/${levelName}/art/terrains/terrain.png`,
      // diffuseSize is WORLD METERS spanned by the base texture, not pixels
      // (same as the *BaseTexSize fields in osmTerrainMaterials.js).
      diffuseSize: worldSize,
      groundmodelName: 'GROUNDMODEL_ASPHALT1',
    },
  };
  // TerrainMaterial texture slots must be own-level or /assets paths only —
  // the material templates guarantee this (beamngTerrainMaterialLibrary.js);
  // TerrainCellMaterial does not resolve .link redirects, so no link routing.
  // (the ground as models: the anchor terrain's materials point at the base texture under its colour name, the only
  // copy written; at terrain.png the game logged "Missing Terrain texture" for every terrain cell)
  const terrainMaterialsJson = JSON.stringify(terrainMaterialDefs, null, 2);
  zip.file(`${base}/art/terrains/main.materials.json`, groundAsModels
    ? terrainMaterialsJson.split(`levels/${levelName}/art/terrains/terrain.png`).join(`levels/${levelName}/${GROUND_TEXTURE_REL}`)
    : terrainMaterialsJson);

  // ── groundModels/mapng_groundmodels.json ──────────────────────────────────
  // Self-contained physics surfaces (Ground-Models.md). Merged after the global
  // /art/groundmodels.json; the terrain materials' `groundmodelName` values link
  // each painted surface (asphalt roads, dirt/gravel tracks, grass, etc.) here.
  zip.file(`${base}/groundModels/mapng_groundmodels.json`, JSON.stringify(MAPNG_GROUND_MODELS, null, 2));

  // ── terrain.terrain.json — update materials list to match .ter contents ────
  const terrainMaterialNames = groundAsModels ? [(pbrResult?.materialNames ?? ['DefaultMaterial'])[0]] : (pbrResult?.materialNames ?? ['DefaultMaterial']);
  const terSize = groundAsModels ? GROUND_ANCHOR_SIZE : size;
  const heightMapSize = terSize * terSize;
  zip.file(`${base}/terrain.terrain.json`, JSON.stringify({
    binaryFormat: 'version(char), size(unsigned int), heightMap(heightMapSize * heightMapItemSize), layerMap(layerMapSize * layerMapItemSize), layerTextureMap(layerMapSize * layerMapItemSize), materialNames',
    datafile: terrainBinaryVirtualPath,
    heightMapItemSize: 2,
    heightMapSize,
    heightmapImage: terrainHeightmapVirtualPath,
    layerMapItemSize: 1,
    layerMapSize: heightMapSize,
    materials: terrainMaterialNames,
    size: terSize,
    version: 9,
  }, null, 2));

  // ── main/items.level.json ──────────────────────────────────────────────────
  zip.file(`${base}/main/items.level.json`,
    toNDJSON([{ class: 'SimGroup', name: 'MissionGroup', persistentId: generatePersistentId() }])
  );

  // ── main/MissionGroup/items.level.json ─────────────────────────────────────
  const missionGroupItems = [
    { __parent: 'MissionGroup', class: 'SimGroup', name: 'sky_and_sun', persistentId: generatePersistentId() },
    { __parent: 'MissionGroup', class: 'SimGroup', name: 'level_objects', persistentId: generatePersistentId() },
    { __parent: 'MissionGroup', class: 'SimGroup', name: 'PlayerDropPoints', persistentId: generatePersistentId() },
    { __parent: 'MissionGroup', class: 'SimGroup', name: 'AIWaypointsGroup', persistentId: generatePersistentId() },
    { __parent: 'MissionGroup', class: 'SimGroup', name: 'AIDecalWaypointsGroup', persistentId: generatePersistentId() },
    { __parent: 'MissionGroup', class: 'SimGroup', name: 'CameraBookmarks', persistentId: generatePersistentId() },
    { __parent: 'MissionGroup', class: 'SimGroup', name: 'Water', persistentId: generatePersistentId() },
    ...((forestFiles.length > 0 || groundCoverObjects.length > 0) ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'vegetation',
      persistentId: generatePersistentId(),
    }] : []),
    ...(barrierFolderItems.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'barriers',
      persistentId: generatePersistentId(),
    }] : []),
    ...(signObjects.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'signs',
      persistentId: generatePersistentId(),
    }] : []),
    ...(streetFurnitureObjects.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'street_furniture',
      persistentId: generatePersistentId(),
    }] : []),
    ...(trafficSignalObjects.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'traffic_signals',
      persistentId: generatePersistentId(),
    }] : []),
    ...(trafficCalmingObjects.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'traffic_calming',
      persistentId: generatePersistentId(),
    }] : []),
    ...(fuelStationObjects.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'gasStations',
      persistentId: generatePersistentId(),
    }] : []),
    ...(carportObjects.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'carports',
      persistentId: generatePersistentId(),
    }] : []),
    ...(garageLightObjects.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'garage_lights',
      persistentId: generatePersistentId(),
    }] : []),
    ...(decalRoads.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'Decal_Roads',
      persistentId: generatePersistentId(),
    }] : []),
    ...(tunnelGroups.items.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'tunnels',
      persistentId: generatePersistentId(),
    }] : []),
  ];
  zip.file(`${base}/main/MissionGroup/items.level.json`, toNDJSON(missionGroupItems));

  const rewriteForLinks = (value) => linkRegistry.rewriteObjectPathsDeep(value);
  const rewrittenBarrierFolderItems = rewriteForLinks(barrierFolderItems);
  const rewrittenSignObjects = rewriteForLinks(signObjects);

  // ── main/MissionGroup/barriers/items.level.json ─────────────────────────
  if (barrierFolderItems.length > 0) {
    zip.file(`${base}/main/MissionGroup/barriers/items.level.json`, toNDJSON(rewrittenBarrierFolderItems));
  }

  // ── main/MissionGroup/signs/items.level.json ────────────────────────────
  // Native BeamNG sign meshes (TSStatic + .link) for OSM stop/give_way nodes.
  if (signObjects.length > 0) {
    zip.file(`${base}/main/MissionGroup/signs/items.level.json`, toNDJSON(rewrittenSignObjects));
  }

  // ── main/MissionGroup/street_furniture/items.level.json ─────────────────
  // Native lamp/bench TSStatics + nightLight PointLights for OSM
  // street_lamp/bench nodes. rewriteForLinks registers .link files for the
  // level-scoped meshes (core /art/shapes paths pass through untouched).
  if (streetFurnitureObjects.length > 0) {
    // each street lamp's glow seen from afar at night (lampGlow.js): one
    // shared shape at the lamp head, night emissive, no collision
    const glowObjects = streetFurnitureObjects
      .filter((o) => o.class === 'SpotLight' && o.nightLight === '1' && /^(street_lamp|pole_lamp)/.test(o.name))
      .map((l) => ({
        __parent: 'street_furniture', class: 'TSStatic', name: `lamp_glow_${l.name.replace(/_light$/, '')}`, persistentId: generatePersistentId(),
        shapeName: `/levels/${levelName}/map_assets/custom_assets/lamp_glow/${LAMP_GLOW_SHAPE}`,
        position: [l.position[0], l.position[1], roundTo(l.position[2] - 0.15, 3)],
        collisionType: 'None', decalType: 'None', nightEmissive: '1',
        nightEmissiveColor: [1, 0.86, 0.66, 1], instanceColor: [0, 0, 0, 1],
      }));
    // a floodlight's bank of lamps, night only
    const floodGlows = (buildingReport.sportsGlows || []).map((g) => ({
      __parent: 'street_furniture', class: 'TSStatic', name: `flood_glow_${g.i}`, persistentId: generatePersistentId(),
      shapeName: `/levels/${levelName}/map_assets/custom_assets/lamp_glow/${FLOOD_GLOW_SHAPE}`,
      position: [roundTo(g.x, 3), roundTo(g.y, 3), roundTo(g.z, 3)], rotationMatrix: rotationMatrixFromYaw(g.yaw), scale: [g.scale, g.scale, g.scale],
      collisionType: 'None', decalType: 'None', nightEmissive: '1',
      nightEmissiveColor: [0.9, 0.95, 1, 1], instanceColor: [0, 0, 0, 1],
    }));
    if (floodGlows.length) {
      const dae = buildFloodGlowDAE();
      if (dae) {
        zip.file(`${base}/map_assets/custom_assets/lamp_glow/${FLOOD_GLOW_SHAPE}`, await toZipBinary(dae));
        appendAll(streetFurnitureObjects, floodGlows);
      }
    }
    if (glowObjects.length || floodGlows.length) {
      const flood = floodGlowMaterialDef(); const lamp = lampGlowMaterialDef();
      zip.file(`${base}/map_assets/custom_assets/lamp_glow/main.materials.json`, JSON.stringify({ [lamp.name]: lamp, [flood.name]: flood }, null, 2));
    }
    if (glowObjects.length) {
      const glowDae = buildLampGlowDAE();
      if (glowDae) {
        zip.file(`${base}/map_assets/custom_assets/lamp_glow/${LAMP_GLOW_SHAPE}`, await toZipBinary(glowDae));
        appendAll(streetFurnitureObjects, glowObjects);
        lampGlowCount = glowObjects.length;
        console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Lamp glows: ${lampGlowCount} (night only, seen from afar)`);
      }
    }
    zip.file(`${base}/main/MissionGroup/street_furniture/items.level.json`, toNDJSON(rewriteForLinks(streetFurnitureObjects)));
  }

  // ── main/MissionGroup/traffic_signals/items.level.json ──────────────────
  // Signal posts + heads; each head names its signals.json instance
  // (signalInstance) so core_trafficSignals lights it with the AI's phase.
  if (trafficSignalObjects.length > 0) {
    zip.file(`${base}/main/MissionGroup/traffic_signals/items.level.json`, toNDJSON(rewriteForLinks(trafficSignalObjects)));
  }

  if (garageLightObjects.length > 0) {
    zip.file(`${base}/main/MissionGroup/garage_lights/items.level.json`, toNDJSON(garageLightObjects));
  }

  // ── main/MissionGroup/carports/items.level.json ─────────────────────────
  if (carportObjects.length > 0) {
    zip.file(`${base}/main/MissionGroup/carports/items.level.json`, toNDJSON(rewriteForLinks(carportObjects)));
  }

  // ── main/MissionGroup/traffic_calming/items.level.json ──────────────────
  // Speed bumps / cushions (Driver Training modules) and humps / tables
  // (Gridmap pieces); rewriteForLinks registers their .link files.
  if (trafficCalmingObjects.length > 0) {
    zip.file(`${base}/main/MissionGroup/traffic_calming/items.level.json`, toNDJSON(rewriteForLinks(trafficCalmingObjects)));
  }

  // ── main/MissionGroup/gasStations/items.level.json + facilities ──────────
  // Working fuel/charging stations: BeamNGGameplayArea + BeamNGPointOfInterest
  // pairs (the in-world pumps) plus the facilities file that ties them together
  // so the engine actually refuels vehicles (Fuel-Station-Setup.md).
  if (fuelStationObjects.length > 0) {
    // rewriteForLinks rewrites the ECA mesh shapeNames and registers .link files.
    zip.file(`${base}/main/MissionGroup/gasStations/items.level.json`, toNDJSON(rewriteForLinks(fuelStationObjects)));
    zip.file(
      `${base}/facilities/facilities.facilities.json`,
      JSON.stringify({ gasStations: fuelStationFacilities }, null, 2)
    );
  }

  // ── main/MissionGroup/Decal_Roads/items.level.json ────────────────────────
  if (decalRoads.length > 0) {
    writeSimGroupTree(zip, `${base}/main/MissionGroup/Decal_Roads`, decalRoads);
  }

  // ── main/MissionGroup/tunnels/… ─────────────────────────────────────────
  // One SimGroup per tunnel: tube pieces + portals, ceiling lights (wcusa
  // fixture, .link registered by rewriteForLinks), Zones / Portals / ambience.
  if (tunnelGroups.items.length > 0) {
    zip.folder(`${base}/main/MissionGroup/tunnels`);
    writeSimGroupTree(zip, `${base}/main/MissionGroup/tunnels`, rewriteForLinks(tunnelGroups.items));
  }


  // Base maps include these groups even when empty.
  zip.file(
    `${base}/main/MissionGroup/AIWaypointsGroup/items.level.json`,
    ''
  );
  zip.file(`${base}/main/MissionGroup/AIDecalWaypointsGroup/items.level.json`, '');

  const skyAndSunItems = [
      {
        __parent: 'sky_and_sun',
        class: 'LevelInfo',
        name: 'theLevelInfo',
        persistentId: generatePersistentId(),
        canvasClearColor: [0, 0, 0, 1],
        fogAtmosphereHeight: 1000,
        fogDensity: fogDensityFor(viewDistanceMeters(options?.viewDistance, worldSize)),
        fogDensityOffset: 0,
        globalEnviromentMap: useUniversalCubemap
          ? 'cubemap_Universal_cubemap_reflection'
          : getGlobalEnvironmentMap(biome),
        gravity: -9.81,
        nearClip: 0.1,
        // (the export panel's View distance: services/viewDistance.js)
        visibleDistance: viewDistanceMeters(options?.viewDistance, worldSize),
        // Depth bias tuned with visibleDistance to keep DecalRoad markings from
        // z-fighting the terrain (LevelInfo.md §decalBias).
        decalBias: 0.0005,
        // Global audio environment + attenuation model (LevelInfo.md). The engine
        // falls back to AudioAmbienceDefault if unset; declare it explicitly.
        soundAmbience: 'AudioAmbienceDefault',
        soundDistanceModel: 'Logarithmic',
        // Time→temperature curve in °C (noon=0, midnight=0.5, wraps at 1).
        temperatureCurveC: [0, 16, 0.25, 22, 0.5, 13, 0.75, 11, 1, 16],
      },
      {
        __parent: 'sky_and_sun',
        class: 'TimeOfDay',
        name: 'tod',
        persistentId: generatePersistentId(),
        startTime: 0.15,
        time: 0.15,
        play: false,
        latitude: roundTo(center.lat, 6),
        longitude: roundTo(center.lng, 6),
        ...skyDate,
        // (the docs' own example writes it as text)
        ...(civilTime ? { utcOffset: String(civilTime.utcOffset) } : {}),
      },
      {
        __parent: 'sky_and_sun',
        class: 'ScatterSky',
        name: 'sunsky',
        persistentId: generatePersistentId(),
        ambientScaleGradientFile: 'art/sky_gradients/default/gradient_ambient.png',
        colorizeGradientFile: 'art/sky_gradients/default/gradient_colorize.png',
        enableFogFallBack: false,
        fogScaleGradientFile: 'art/sky_gradients/default/gradient_fog.png',
        shadowDistance: 1500,
        skyBrightness: 40,
        sunScaleGradientFile: 'art/sky_gradients/default/gradient_sunscale.png',
        texSize: 2048,
      },
      ...cloudObjects,
  ];
  const rewrittenSkyAndSunItems = rewriteForLinks(skyAndSunItems);

  // ── main/MissionGroup/sky_and_sun/items.level.json ───────────────────────
  zip.file(`${base}/main/MissionGroup/sky_and_sun/items.level.json`, toNDJSON(rewrittenSkyAndSunItems));

  // ── main/MissionGroup/level_objects/items.level.json ──────────────────────
  // TerrainBlock referencing the .ter file and the PBR material texture set.
  // - squareSize:        real-world meters per terrain grid square
  // - maxHeight:         elevation range in meters (maps ter 0→65535 to 0→maxHeight)
  // - baseTexSize:       resolution of the base color texture (matches satellite pixel size)
  // - terrainFile:       leading-slash path (BeamNG vanilla convention)
  // - materialTextureSet: links to the TerrainMaterialTextureSet for PBR atlas sizing
  // - minimapImage:      left empty; filled in by the World Editor when a minimap is baked
  //
  // TSStatic (optional): OSM 3D objects DAE, placed at world origin.
  // The DAE geometry is already in BeamNG world-space — no rotation or scale
  // needed on the TSStatic. Collada up_axis is declared Z_UP in the file.
  const levelObjectItems = [{
    __parent: 'level_objects',
    class: 'TerrainBlock',
    name: 'theTerrain',
    persistentId: generatePersistentId(),
    // (the ground as models: the anchor terrain, flat and small, out of sight under the spawn: GROUND_ANCHOR_SIZE)
    position: groundModels ? groundAnchorPosition(spawnPosition) : [-halfExtent, -halfExtent, terrainBlockZ],
    squareSize: groundModels ? GROUND_ANCHOR_SQUARE_M : squareSize,
    maxHeight: groundModels ? 1 : terrainBlockMaxHeight,
    baseTexSize: groundModels ? GROUND_ANCHOR_SIZE : size,
    terrainFile: terrainBinaryVirtualPath,
    materialTextureSet: pbrResult?.textureSetName ?? '',
    // Point the terrain block's minimap at the base color texture (north-up
    // top-down). BeamNG convention: leading "levels/…", no leading slash.
    minimapImage: `levels/${levelName}/${minimapImageRel}`,
  }];

  // (experimental) the ground models: one TSStatic a tile at the origin (their points are in level coordinates), the
  // visible mesh its collision and what decals lie on
  if (groundModels) {
    for (const t of groundModels.tiles) {
      zip.file(`${base}/${GROUND_MODEL_DIR}/ground_${t.key}.dae`, await toZipBinary(t.data));
      levelObjectItems.push({
        __parent: 'level_objects',
        class: 'TSStatic',
        name: `ground_${t.key}`,
        persistentId: generatePersistentId(),
        position: [0, 0, 0],
        shapeName: `/levels/${levelName}/${GROUND_MODEL_DIR}/ground_${t.key}.dae`,
        collisionType: 'Collision Mesh',
        decalType: 'Collision Mesh',
        prebuildCollisionData: 0,
        useInstanceRenderData: true,
      });
    }
    const terrainDefs = new Map(Object.values(pbrResult?.materialDefs || {}).filter((d) => d?.internalName).map((d) => [d.internalName, d]));
    zip.file(`${base}/${GROUND_MODEL_DIR}/main.materials.json`, JSON.stringify(groundModelMaterialDefs(levelName, groundModels.groundModels, terrainDefs, worldSize), null, 2));
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Ground models written: ${groundModels.tiles.length} TSStatic(s) in level_objects; the TerrainBlock is only the small flat anchor at ${groundAnchorPosition(spawnPosition).map((v) => v.toFixed(1)).join(', ')} (${GROUND_ANCHOR_DEPTH_M} m under the spawn).`);
  }

  // the building tiles: lit windows at night as the old single shape had them
  for (const t of buildingTileDaes) {
    levelObjectItems.push({
      __parent: 'level_objects',
      class: 'TSStatic',
      name: `buildings_${t.key}`,
      persistentId: generatePersistentId(),
      position: [roundTo(t.origin[0], 3), roundTo(t.origin[1], 3), 0],
      shapeName: `/levels/${levelName}/map_assets/custom_assets/osm_objects/buildings/bld_${t.key}.dae`,
      collisionType: 'Collision Mesh',
      decalType: 'Collision Mesh',
      prebuildCollisionData: 0,
      useInstanceRenderData: true,
      instanceColor: [0, 0, 0, 1],
      nightEmissive: '1',
      nightEmissiveColor: '255 214 160',
    });
  }

  if (osmDaeBlob) {
    levelObjectItems.push({
      __parent: 'level_objects',
      class: 'TSStatic',
      name: 'osm_objects',
      persistentId: generatePersistentId(),
      position: [0, 0, 0],
      shapeName: `/levels/${levelName}/map_assets/custom_assets/osm_objects/osm_objects.dae`,
      collisionType: 'Collision Mesh',
      decalType: 'Collision Mesh',
      prebuildCollisionData: 0,
      useInstanceRenderData: true,
      // lit windows at night (beamngBuildings.js NIGHT_WINDOWS): the
      // environment sets instanceColor to this warm interior light at dusk
      instanceColor: [0, 0, 0, 1],
      nightEmissive: '1',   // (a string, as official levels write it: JSON true or 1 is dropped)
      nightEmissiveColor: '255 214 160',
    });
  }



  // Curbs collide; decals don't project onto them (edge blends stay on the ground).
  for (const t of sidewalkTileDaes) {
    levelObjectItems.push({
      __parent: 'level_objects',
      class: 'TSStatic',
      name: `sidewalks_${t.key}`,
      persistentId: generatePersistentId(),
      position: [0, 0, 0],
      shapeName: `/levels/${levelName}/map_assets/custom_assets/sidewalks/sidewalks_${t.key}.dae`,
      collisionType: 'Collision Mesh',
      decalType: 'None',
      prebuildCollisionData: 0,
      useInstanceRenderData: true,
    });
  }

  // Bridge decks, two objects per bridge, both colliding: the road surface,
  // which the road decals project onto, and the rest (parapets, sides,
  // girders, piers), which they must not smear down (decalType: None).
  for (const { key, origin, data, deckData, extras } of bridgeDaes) {
    if (data) {
      levelObjectItems.push({
        __parent: 'level_objects',
        class: 'TSStatic',
        name: `bridge_${key}`,
        persistentId: generatePersistentId(),
        position: origin,
        shapeName: `/levels/${levelName}/map_assets/custom_assets/bridges/bridge_${key}.dae`,
        collisionType: 'Collision Mesh',
        decalType: 'None',
        prebuildCollisionData: 0,
        useInstanceRenderData: true,
      });
    }
    for (const e of extras || []) {
      levelObjectItems.push({
        __parent: 'level_objects', class: 'TSStatic', name: `bridge_${key}_${e.kind}`, persistentId: generatePersistentId(), position: origin,
        shapeName: `/levels/${levelName}/map_assets/custom_assets/bridges/bridge_${key}_${e.kind}.dae`,
        collisionType: 'Collision Mesh', decalType: 'None', prebuildCollisionData: 0, useInstanceRenderData: true,
      });
    }
    if (deckData) {
      levelObjectItems.push({
        __parent: 'level_objects',
        class: 'TSStatic',
        name: `bridge_${key}_deck`,
        persistentId: generatePersistentId(),
        position: origin,
        shapeName: `/levels/${levelName}/map_assets/custom_assets/bridges/bridge_${key}_deck.dae`,
        collisionType: 'Collision Mesh',
        prebuildCollisionData: 0,
        useInstanceRenderData: true,
      });
    }
  }

  // Railway track, one object per tile (railTrack.js): ballast and rails
  // collide; no decal projects onto it.
  for (const { key, origin } of railways?.daes || []) {
    levelObjectItems.push({
      __parent: 'level_objects', class: 'TSStatic', name: `railway_track_${key}`, persistentId: generatePersistentId(), position: origin,
      shapeName: `/levels/${levelName}/map_assets/custom_assets/railways/track_${key}.dae`,
      collisionType: 'Collision Mesh', decalType: 'None', prebuildCollisionData: 0, useInstanceRenderData: true,
    });
  }

  // Overhead wires, one object per tile so the engine culls them by tile.
  for (const { key } of powerWireDaes) {
    levelObjectItems.push({
      __parent: 'level_objects',
      class: 'TSStatic',
      name: `power_wires_${key}`,
      persistentId: generatePersistentId(),
      position: [0, 0, 0],
      shapeName: `/levels/${levelName}/map_assets/custom_assets/power_lines/wires_${key}.dae`,
      collisionType: 'None',
      decalType: 'None',
      useInstanceRenderData: true,
    });
  }

  if (backdropDaeBlob) {
    levelObjectItems.push({
      __parent: 'level_objects',
      class: 'TSStatic',
      name: 'terrain_backdrop',
      persistentId: generatePersistentId(),
      position: [0, 0, 0],
      shapeName: `/levels/${levelName}/map_assets/custom_assets/terrain_backdrop/terrain_backdrop.dae`,
      // (drivable: the DAE has no collision mesh, so the default "Collision Mesh"
      // left it with none; ~260k triangles in all, cheap enough as its own)
      collisionType: 'Visible Mesh',
      decalType: 'Visible Mesh',
      useInstanceRenderData: true,
    });
  }

  if (mapngFlagFiles.length > 0) {
    levelObjectItems.push({
      __parent: 'level_objects',
      class: 'TSStatic',
      name: 'mapng_flag_marker',
      persistentId: generatePersistentId(),
      position: mapngFlagPosition,
      shapeName: `/levels/${levelName}/map_assets/custom_assets/mapng_flag/flagng.dae`,
      useInstanceRenderData: true,
    });
  }

  const rewrittenLevelObjectItems = rewriteForLinks(levelObjectItems);
  const rewrittenWaterObjects = linkRegistry.rewriteObjectPathsDeep(waterObjects, { textures: true });

  zip.file(`${base}/main/MissionGroup/level_objects/items.level.json`,
    toNDJSON(rewrittenLevelObjectItems)
  );

  zip.file(`${base}/main/MissionGroup/Water/items.level.json`,
    toNDJSON(rewrittenWaterObjects)
  );

  const vegetationItems = [
    ...(forestFiles.length > 0 ? [{
      __parent: 'vegetation',
      class: 'Forest',
      name: 'theForest',
      persistentId: generatePersistentId(),
      lodReflectScalar: 0,
    }, {
      // Global directional wind so placed forest items actually sway (Forest.md
      // §ForestWindEmitter). Without an active emitter the trees are static —
      // base levels always ship one. radialEmitter:false makes it level-wide so
      // position is irrelevant. Values are deliberately gentle: the wind sim
      // runs every frame for every visible forest item, and the original
      // strength-1 / gustFrequency-3 / turbulenceFrequency-2 combination kept
      // GPUs/CPUs working hard near dense tree coverage.
      __parent: 'vegetation',
      class: 'ForestWindEmitter',
      name: 'forest_wind',
      persistentId: generatePersistentId(),
      position: [0, 0, 0],
      windEnabled: true,
      radialEmitter: false,
      strength: 0.3,
      gustStrength: 0.15,
      gustFrequency: 0.5,
      gustYawAngle: 5,
      gustYawFrequency: 1,
      turbulenceStrength: 0.1,
      turbulenceFrequency: 0.5,
    }] : []),
    ...groundCoverObjects,
  ];
  const rewrittenVegetationItems = rewriteForLinks(vegetationItems);
  const rewrittenManagedForestItemData = rewriteForLinks(managedForestItemData);

  if (vegetationItems.length > 0) {
    zip.file(`${base}/main/MissionGroup/vegetation/items.level.json`, toNDJSON(rewrittenVegetationItems));
    if (forestFiles.length > 0) {
      zip.file(`${base}/art/forest/managedItemData.json`, JSON.stringify(rewrittenManagedForestItemData, null, 2));
      for (const forestFile of forestFiles) {
        zip.file(`${base}/${forestFile.path}`, forestFile.contents);
      }
    }
  }

  const linkFiles = linkRegistry.getLinkFiles();
  if (linkFiles.length > 0) {
    for (const linkFile of linkFiles) {
      zip.file(linkFile.path, linkFile.contents);
    }
  }

  // ── main/MissionGroup/PlayerDropPoints/items.level.json ───────────────────
  // Spawn position: midpoint of nearest road to terrain center (or center
  // fallback), 3 m above the terrain surface at that point.
  // rotationMatrix: 9-element flat row-major matrix aligning the vehicle with
  // the road tangent direction at the spawn point.
  // The user's points add a sphere each (spawnPlan, by info.json); the
  // default one is always spawn_default.
  const playerDropPointItems = spawnPlan.spheres.map((sp) => ({
      __parent: 'PlayerDropPoints',
      class: 'SpawnSphere',
      dataBlock: 'SpawnSphereMarker',
      name: sp.name,
      persistentId: generatePersistentId(),
      position: sp.position,
      rotationMatrix: sp.rotationMatrix,
      radius: 5,
    }));

  zip.file(`${base}/main/MissionGroup/PlayerDropPoints/items.level.json`, toNDJSON(playerDropPointItems));

  // ── main/MissionGroup/CameraBookmarks/items.level.json ─────────────────────
  // Editor camera bookmarks (CameraBookmark.md; every official level ships a
  // CameraBookmarks group). One bookmark frames the whole map from the south,
  // one frames the spawn area — useful starting viewpoints for first-time
  // editing and screenshot workflows. Matrices: row0=right, row1=forward,
  // row2=up; forward tilted down toward +Y (north).
  const PITCH_DOWN_45 = [1, 0, 0, 0, 0.707107, -0.707107, 0, 0.707107, 0.707107];
  const PITCH_DOWN_30 = [1, 0, 0, 0, 0.866025, -0.5, 0, 0.5, 0.866025];
  const cameraBookmarkItems = [
    {
      __parent: 'CameraBookmarks',
      class: 'CameraBookmark',
      dataBlock: 'CameraBookmarkMarker',
      name: 'map_overview',
      internalName: 'map_overview',
      persistentId: generatePersistentId(),
      position: [0, roundTo(-worldSize * 0.35, 1), roundTo(maxHeight + worldSize * 0.35, 1)],
      rotationMatrix: PITCH_DOWN_45,
    },
    {
      __parent: 'CameraBookmarks',
      class: 'CameraBookmark',
      dataBlock: 'CameraBookmarkMarker',
      name: 'spawn_area',
      internalName: 'spawn_area',
      persistentId: generatePersistentId(),
      position: [
        spawnPosition[0],
        roundTo(spawnPosition[1] - 25, 1),
        roundTo(spawnPosition[2] + 15, 1),
      ],
      rotationMatrix: PITCH_DOWN_30,
    },
  ];
  zip.file(`${base}/main/MissionGroup/CameraBookmarks/items.level.json`, toNDJSON(cameraBookmarkItems));

  // NOTE: no main.level.json is written. The modern `main/` folder tree is the
  // preferred level entry point (Level-Metadata.md §Level discovery); official
  // levels ship only `main/`. The legacy monolithic file used to be emitted as a
  // "fallback" but drifted from the folder tree (it lacked Decal_Roads, roads,
  // and AIWaypointsGroup), risking a silently degraded level if a loader ever
  // preferred it over `main/`.

  validateBeamNGZipStructure(zip, base, {
    requiresVegetation: vegetationItems.length > 0,
    requiresBarriers: barrierFolderItems.length > 0,
    requiresSigns: signObjects.length > 0,
    requiresDecalRoads: decalRoads.length > 0,
    groundAsModels: !!groundModels,
  });

  // JSZip's percent counts files, so one 1 GB terrain.ter held it at 5 %
  // for over a minute: weigh each entry by its cost (per file + per MB).
  const zipEntries = Object.values(zip.files).filter((f) => !f.dir);
  const entryCost = (name) => ZIP_FILE_COST_S + ((zipEntryBytes.get(name) || 0) / 1048576) * ZIP_MB_COST_S;
  const zipTotalBytes = zipEntries.reduce((n, f) => n + (zipEntryBytes.get(f.name) || 0), 0);
  const zipTotalCost = zipEntries.reduce((n, f) => n + entryCost(f.name), 0);
  beginStep('compress', `Compressing ${zipEntries.length} files (${formatBytes(zipTotalBytes)}) into the level ZIP…`);
  await yield_();
  const zipFilename = `${levelName}.zip`;
  let zipCostDone = 0;
  let zipCurrentFile = null;
  let lastZipReportAt = 0;
  // the big entries compressed natively first (mostly done while the export ran: what is left is a short drain;
  // writing the archive is most of the step, 5 of 5.5 s at 1024 in the browser)
  const PRECOMPRESS_SHARE = 0.15;
  let zipShare = 0;
  const precompressed = await precompressZipEntries(zip, JSZip, {
    compressor: zipCompressor,
    onProgress: (fraction, name) => {
      const now = performance.now();
      if (now - lastZipReportAt < 250) return;
      lastZipReportAt = now;
      report(`Compressing the level ZIP (${formatBytes(zipTotalBytes)}, ${zipEntries.length} files): ${name.replace(`levels/${levelName}/`, '')}…`, fraction * PRECOMPRESS_SHARE);
    },
  });
  if (precompressed) {
    zipShare = PRECOMPRESS_SHARE;
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} ZIP: ${precompressed} big entries compressed natively.`);
  }
  const onZipPercent = (pct, currentFile) => {
    if (currentFile && currentFile !== zipCurrentFile) {
      if (zipCurrentFile) zipCostDone += entryCost(zipCurrentFile);
      zipCurrentFile = currentFile;
    }
    const now = performance.now();
    if (now - lastZipReportAt < 250) return;
    lastZipReportAt = now;
    const fraction = zipShare + (1 - zipShare) * (zipTotalCost > 0 ? zipCostDone / zipTotalCost : (Number(pct) || 0) / 100);
    const current = zipCurrentFile && !zipCurrentFile.endsWith('/')
      ? ` ${zipCurrentFile.replace(`levels/${levelName}/`, '')} (${formatBytes(zipEntryBytes.get(zipCurrentFile) || 0)})`
      : '';
    report(`Compressing the level ZIP (${formatBytes(zipTotalBytes)}, ${zipEntries.length} files)${current ? `:${current}` : ''}…`, fraction);
  };
  // Stream the archive to disk (OPFS) when available so the ~1 GB output never
  // has to accumulate in the JS heap; fall back to the in-memory blob elsewhere.
  // (options.zipSink { write(chunk) }: the caller's own file, written as it
  // comes; the desktop app's export runner. The result then has no blob.)
  let zipBlob = null; let zipDelivery;
  if (options.zipSink) {
    await streamZipToWritable(zip, options.zipSink, onZipPercent);
    zipDelivery = 'sink';
  } else {
    zipBlob = await generateZipToOPFS(zip, zipFilename, onZipPercent);
    zipDelivery = 'opfs-stream';
  }
  if (!zipBlob && zipDelivery !== 'sink') {
    zipDelivery = 'in-memory';
    zipBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', streamFiles: true });
  }
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} ZIP generated:`, {
    filename: zipFilename,
    blobType: zipBlob?.type,
    blobSize: zipBlob?.size,
    delivery: zipDelivery,
    levelName,
  });
  finishProcessingLog();
  lastPct = 100;
  onProgress?.({ step: 'Done', pct: 100, elapsedMs: performance.now() - exportT0, completed: processingLog[processingLog.length - 1] ?? null });
  if (exportState.chunkZAdjust?.moves) { const m = exportState.chunkZAdjust.moves; console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: where the seam blend moved the ground by over 5 cm, ${m.ground} road node(s) and object(s) on the ground moved with it, ${m.part} near it moved in part, ${m.off} off the ground (tunnels, decks, structures) kept their heights.`); }
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Completed exportBeamNGLevel`);
  return {
    blob: zipBlob, filename: `${levelName}.zip`, structureChecks, ingameProbes,
    // (a chunk: its final heights for its neighbours' seams, services/chunkedExport.js)
    ...(keepFinalHeights ? { finalHeights: Float32Array.from(exportTerrainData.heightMap), finalMinHeight: exportTerrainData.minHeight, finalRoads: decalRoads?.seamRoads || [] } : {}),
    // (the level's reports for the "done" window, read there without opening the zip again: export_report.md, and
    // export_report.json with the map data, for "Save report")
    report: reportMarkdown,
    reportJson,
    // (for the export history: each step's time, and the steps reused from the last export)
    steps: processingLog.map((e) => ({ step: e.step, ms: Math.round(e.durationMs) })),
    reused: [...reusedSteps],
  };
}

// (tests: the planting on its own)
export { buildForestPlacements as __buildForestPlacements };
export { filterOSMFeaturesToBounds as __filterOSMFeaturesToBounds };
