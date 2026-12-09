// The export's set-up: its options, the level's name, progress and the step clock.
// Stages of the level export (runBeamNGLevelExport in exportBeamNGLevel.js runs them in order). Each takes
// what it needs from the export's shared object and leaves on it what later stages need.
import { shapingSwitches } from './structures/shaping.js';
import { DEFAULT_SIDEWALK_LOOK, setCurbHeight } from './beamngSidewalks.js';
import { contentOn } from './buildContent.js';
import { BEAMNG_EXPORT_SERVICE_LOG, computeBeamNGTerrainSize } from './beamngExportBase.js';
import { exportState, setSafeCaps, setPaintSwitches } from './beamngExportState.js';
import { exportPhaseWeights } from './beamngExportReport.js';

export function exportSetup(ex) {
  const { options } = ex;
  let { center } = ex;
  // (the map data as it came in, before What to build leaves anything out: bundled for bug reports, addSourceData)
  const sourceOsmFeatures = ex.terrainData?.osmFeatures;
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
    // a chunk: the whole level's centre { lat, lng } (the place the level is at: its country and road rules, sky, clock,
    // description and stamp are the level's, not the chunk's own middle's) and the chunk's place in the level
    // { x, y }: level metres = chunk metres + this (the spawn is wanted near the level's middle)
    levelCenter = null,
    chunkOffsetM = null,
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
  if (Array.isArray(chunkCore) && Number.isFinite(levelCenter?.lat) && Number.isFinite(levelCenter?.lng)) {
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: the level's centre ${levelCenter.lat.toFixed(5)}, ${levelCenter.lng.toFixed(5)} stands for the place (road rules, sky, clock, description), not this chunk's own ${center?.lat?.toFixed?.(5)}, ${center?.lng?.toFixed?.(5)}.`);
    center = { lat: levelCenter.lat, lng: levelCenter.lng }; ex.center = center;
  }
  ex.levelCentreXY = Array.isArray(chunkCore) && Number.isFinite(chunkOffsetM?.x) && Number.isFinite(chunkOffsetM?.y) ? [-chunkOffsetM.x, -chunkOffsetM.y] : null;
  ex.spawnScore = null;
  exportState.groundAsModels = !!groundAsModels;
  exportState.chunkZAdjust = null;
  {
    // (the chunk's test in its own world metres: pixel x = x / sq + N / 2, row y = N / 2 - y / sq)
    const N = Number(ex.terrainData?.width) || 0;
    const sqC = Number(ex.terrainData?.processingMetersPerPixel) > 0 ? Number(ex.terrainData.processingMetersPerPixel) : 1;
    exportState.chunkOwns = Array.isArray(chunkCore) && chunkCore.length === 4 && N > 0
      ? (x, y) => { const px = x / sqC + N / 2; const py = N / 2 - y / sqC; return px >= chunkCore[0] && px < chunkCore[2] && py >= chunkCore[1] && py < chunkCore[3]; }
      : null;
    exportState.chunkOwnsSpec = exportState.chunkOwns ? { core: [...chunkCore], N, sq: sqC } : null;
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
    terrainWidth: ex.terrainData?.width,
    terrainHeight: ex.terrainData?.height,
    hasBounds: !!ex.terrainData?.bounds,
    osmFeatureCount: Array.isArray(ex.terrainData?.osmFeatures) ? ex.terrainData.osmFeatures.length : null,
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
  const featureTypeCount = (type) => (ex.terrainData?.osmFeatures || []).reduce((n, f) => n + (f?.type === type ? 1 : 0), 0);
  const phaseWeights = exportPhaseWeights({
    size: computeBeamNGTerrainSize(ex.terrainData.width, ex.terrainData.height),
    osmFeatureCount: Array.isArray(ex.terrainData?.osmFeatures) ? ex.terrainData.osmFeatures.length : 0,
    roadCount: roadType === 'none' ? 0 : featureTypeCount('road'),
    buildingCount: includeBuildings ? featureTypeCount('building') : 0,
    includeBackdrop,
    fineDetail: shapeDetail && !!ex.terrainData?.coarseElevation,
    bridgeLidar: roadType !== 'none' && includeBridges && options.lidarDecks !== false && (options.structureSolver ?? 'v2') === 'v2',
  });
  const totalWeight = Object.values(phaseWeights).reduce((sum, w) => sum + w, 0);
  let weightDone = 0;
  ex.lastPct = 0;
  ex.currentStep = null;   // { phase, step, pct }
  ex.currentStepStartedAt = exportT0;
  // Overall percent: the phases finished plus the share of the current one
  // done, never moving backwards and holding 100 for the end.
  const percentAt = (fraction) => {
    const w = ex.currentStep ? (phaseWeights[ex.currentStep.phase] ?? 0) : 0;
    const pct = Math.floor(((weightDone + w * Math.max(0, Math.min(1, fraction))) / totalWeight) * 100);
    ex.lastPct = Math.max(ex.lastPct, Math.min(99, pct));
    return ex.lastPct;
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
      phase: ex.currentStep?.phase ?? null, phaseFraction: Math.max(0, Math.min(1, fraction)), phaseWeights,
    });
  };
  /**
   * Close the active step into the processing log.
   */
  const closeStep = () => {
    if (ex.currentStep === null) return null;
    const entry = { step: ex.currentStep.step, pct: ex.currentStep.pct, durationMs: performance.now() - ex.currentStepStartedAt };
    processingLog.push(entry);
    weightDone += phaseWeights[ex.currentStep.phase] ?? 0;
    ex.currentStep = null;
    return entry;
  };
  /**
   * Start a timed processing step (one of exportPhaseWeights' phases).
   */
  const beginStep = (phase, step) => {
    const completed = closeStep();
    ex.currentStep = { phase, step, pct: 0 };
    ex.currentStep.pct = percentAt(0);
    ex.currentStepStartedAt = performance.now();
    report(step, 0, completed);
  };
  const finishProcessingLog = () => { closeStep(); };
  // (steps taken from the step cache, unchanged since the last export)
  const reusedSteps = [];
  Object.assign(ex, {
    sourceOsmFeatures, baseTexture, includeBuildings, sidewalksWanted, roadSurface, groundAsModels, groundKeepSquare,
    groundShape, chunkCore, seamBlend, seamDebug, previewTitle, seamRoads, levelTunnels, keepFinalHeights,
    groundMaxError, requestedTreeMix, sidewalkLook, includeBackdrop, includeBridges, includeTunnels, includeWater,
    seaLevelOffset, includeNativeBarriers, safeCaps, includeTrees, forestDensity, includeRocks,
    backdropElevationSource, backdropGpxzApiKey, backdropImagery, backdropStitchLimit, roadType, biomeId,
    requestedLevelName, country, rightHandDrive, onProgress, includeSidewalks, sidewalkStrips, curbHeightM,
    shapingOptions, shaping, shapeExtras, shapeDetail, pbrSource, yield_, exportStartedAt, exportT0, processingLog,
    report, beginStep, finishProcessingLog, reusedSteps,
  });
}
