// The export's first stages: what to build, the terrain's frame with the regional look and road rules, and
// the roads.
// Stages of the level export (runBeamNGLevelExport in exportBeamNGLevel.js runs them in order). Each takes
// what it needs from the export's shared object and leaves on it what later stages need.
import { frameUV, levelXY, levelLatLng } from './mapFrame.js';
import { setGroundPack } from './groundTexturePack.js';
import { backgroundLookup, filterFeaturesByBackground, rawWeightLookup } from './backgroundMask.js';
import { shapeRows, shapeOf, hasShape, keepSquareFor } from './batchShape.js';
import { footprintClipper } from './footprintClip.js';
import { isGarageFeature } from './beamngBuildings.js';
import { SHAPE_IMPOSTER_FILES } from './beamngTreeLibrary.js';
import { TEXTURE_LINK_TARGETS } from './textureLinkTargets.js';
import { prepareCroppedTerrainData } from './cropTerrain.js';
import { gradeGarageFootprints } from './buildingFoundations.js';
import { leaveBridgeBuildings } from './bridgeBuildings.js';
import { keepInPlace } from './keepInPlace.js';
import { addFineGroundDetail } from './terrainDetail.js';
import { resolveBuildingRoadConflicts } from './buildingRoadConflicts.js';
import { createBeamNGLinkFileRegistry } from './beamngLinkFiles.js';
import { resolveRoadRulesAt } from './countryRules.js';
import { applyRegionalWidths } from './regionalWidths.js';
import { inferCrossingSidewalks } from './beamngSidewalks.js';
import { buildUrbanRoadClassifier, markShortSpans, withoutAssumedParking } from './roadWidth.js';
import { getBeamNGBiomeById, getTrafficProfile } from './beamngBiomeCatalog.js';
import { resolveRegionalBiome } from './beamngRegion.js';
import {
  contentExportOptions, contentOn, filterOsmByTags, filterWaterKinds, filterFootBridges,
} from './buildContent.js';
import {
  BEAMNG_EXPORT_SERVICE_LOG, formatNumber, computeBeamNGTerrainSize, filterOSMFeaturesToBounds, computeSquareSize,
  sanitizeLevelId,
} from './beamngExportBase.js';
import { setRoadEdgeMargin } from './beamngExportState.js';
import { findSpawnPosition } from './beamngSpawn.js';
import { sampleMeanHeight, prefetchLidarDecks } from './beamngLidarDecks.js';
import { generateDecalRoadsYielding } from './beamngDecalRoads.js';

export async function exportContentChoice(ex) {
  const { beginStep, yield_, options, groundShape, chunkCore } = ex;

  beginStep('prepare', `Preparing ${ex.terrainData.width}×${ex.terrainData.height} terrain and ${Array.isArray(ex.terrainData?.osmFeatures) ? ex.terrainData.osmFeatures.length : 0} OSM features…`);
  await yield_();

  // (an outline tagged building=no is not a building: data parsed before the parser knew it (a cached Generate, a
  // test area) still had one, a water-sports base's 5,400 m2 grounds by Lac de Tignes standing over the beach)
  if ((ex.terrainData?.osmFeatures || []).some((f) => f?.type === 'building' && f.tags?.building === 'no' && !f.tags?.historic)) {
    ex.terrainData = { ...ex.terrainData, osmFeatures: ex.terrainData.osmFeatures.filter((f) => !(f?.type === 'building' && f.tags?.building === 'no' && !f.tags?.historic)) };
  }

  // What to build (services/buildContent.js): the OSM features of every
  // feature switched off, and the tags left out one by one, gone from the
  // export's data before anything is built
  const contentChoice = contentExportOptions(options.contentOff, options.excludeTags);
  const contentFilter = filterOsmByTags(ex.terrainData?.osmFeatures, contentChoice.excludeTags);
  if (contentFilter.removed) {
    ex.terrainData = { ...ex.terrainData, osmFeatures: contentFilter.features };
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} What to build: ${contentChoice.contentOff.length} feature(s) off; ${contentFilter.removed} OSM features left out (${Object.entries(contentFilter.byTag).slice(0, 8).map(([k, n]) => `${k} ${n}`).join(', ')}).`);
  }
  // a shaped level: the map data kept to the footprint (services/footprintClip.js), nothing built where there is no
  // ground; and the ground models' square test from the same rects
  let footprint = null;
  if (hasShape(groundShape)) {
    if (groundShape.size !== ex.terrainData.width || ex.terrainData.width !== ex.terrainData.height || !ex.terrainData.bounds) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Shape: skipped, its grid (${groundShape.size}) is not the terrain's (${ex.terrainData.width}×${ex.terrainData.height}); the whole square is built.`);
    } else {
      const fc = footprintClipper(ex.terrainData.bounds, groundShape);
      const before = (ex.terrainData.osmFeatures || []).length;
      const { features, stats } = fc.clip(ex.terrainData.osmFeatures);
      ex.terrainData = { ...ex.terrainData, osmFeatures: features };
      let px = 0; const rows = shapeRows(groundShape, groundShape.size); for (const r of rows) if (r) for (const [a, b] of r) px += b - a;
      footprint = { keepSquare: keepSquareFor(groundShape), rows, size: groundShape.size };
      // (a chunk's buildings: each mesh by the one chunk whose core holds its middle, services/beamngBuildings.js
      // ringOwned; the features stay, so what stands by a neighbour's building still sees it)
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Shape: ${shapeOf(groundShape).runs ? 'a corridor' : `${shapeOf(groundShape).rects.length} tile(s)`}, footprint ${formatNumber(px, 0)} px (${formatNumber((100 * px) / (groundShape.size * groundShape.size), 1)}% of the ${groundShape.size}² grid); map data kept to it: ${before} feature(s) in, ${stats.kept} kept whole, ${stats.cut} line(s) cut at its edge into ${stats.pieces} piece(s), ${stats.dropped} outside dropped.`);
    }
  }
  const built = (id) => contentOn(options, id);
  // (Fine-tuning, "Assume street parking": off unless asked for. Town streets with no parking
  // tags are then built without the default parking lane a side: roadWidth.js)
  if (options.assumeParking !== true) {
    const np = withoutAssumedParking(ex.terrainData?.osmFeatures);
    if (np.changed) {
      ex.terrainData = { ...ex.terrainData, osmFeatures: np.features };
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Street parking not assumed: ${np.changed} street(s) built at their driving width.`);
    }
  }
  // (footbridges switched off: gone with their stretch of path)
  {
    const fb = filterFootBridges(ex.terrainData?.osmFeatures, options);
    if (fb.removed) {
      ex.terrainData = { ...ex.terrainData, osmFeatures: fb.features };
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} What to build: ${fb.removed} footbridge(s) left out.`);
    }
  }
  // (the water kinds switched off: rivers, lakes, the sea's coastline)
  {
    const w = filterWaterKinds(ex.terrainData?.osmFeatures, options);
    if (w.removed) {
      ex.terrainData = { ...ex.terrainData, osmFeatures: w.features };
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} What to build: water left out: ${['rivers', 'lakes', 'sea'].filter((id) => !built(id)).join(', ')} (${w.removed} OSM features).`);
    }
  }
  Object.assign(ex, { contentChoice, contentFilter, footprint, built });
}

export async function exportTerrainFrame(ex) {
  const {
    report, options, sidewalksWanted, includeBuildings, shapeExtras, yield_, seamBlend, center, requestedLevelName,
    biomeId, country, rightHandDrive, roadType, shapeDetail, beginStep, includeBridges, shapingOptions,
  } = ex;

  // BeamNG TerrainBlock expects square power-of-two terrain dimensions.
  // Center-crop everything (heightmap, bounds, textures) so terrain, texture,
  // and OSM objects share the same footprint.
  // A chunk (chunkCore set: services/chunkedExport.js) writes no terrain of its own (the ground as models over a flat
  // anchor, and in phase 2 the merge writes the level's one terrain), so it keeps its own size: a 2304 chunk cut to
  // 2048 put its core and its road cuts 128 px off, and no road joined across a seam (plan "Phase 2", 2026-12-06).
  let td = ex.terrainData;
  const isChunk = Array.isArray(ex.chunkCore) && ex.chunkCore.length === 4;
  const targetBeamNGSize = isChunk ? td.width : computeBeamNGTerrainSize(td.width, td.height);
  if (isChunk && td.width !== td.height) throw new Error(`a chunk must be square (${td.width} x ${td.height})`);
  if (isChunk && td.width !== computeBeamNGTerrainSize(td.width, td.width)) report(`Chunk of ${td.width}×${td.width}: kept at its own size (a chunk writes no terrain of its own)…`);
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
  // Winter Wonderland (Setup > Extras, winterWonderland.js): stamped on the terrain data, which every step reads
  if (options.winterWonderland === true) {
    exportTerrainData = { ...exportTerrainData, winterWonderland: true, winterIcyRoads: options.winterIcyRoads !== false };
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Winter Wonderland's own switches: icy roads ${options.winterIcyRoads !== false ? 'on' : 'off (no ice on bridge decks or on roads beside water; frozen lakes stay)'}, snowfall ${options.winterSnowfall !== false ? 'on' : 'off (no falling snow)'}.`);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Winter Wonderland is on: snow over all ground and roads, ice on bridge decks and on roads beside water, firs for every tree, strings of lights on eaves, parapets and some trees. The level needs BeamNG 0.41 or newer (its snow and ice ground).`);
  }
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
  // (the texture pack's ground sets for this export, or none: services/groundTexturePack.js)
  setGroundPack(ex.options.buildingTexturePack || null, { seed: `${ex.center?.lat},${ex.center?.lng}`, levelName });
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

  ({ position: ex.spawnPosition, rotationMatrix: ex.spawnRotationMatrix } =
    findSpawnPosition(exportTerrainData, center, squareSize));

  // DecalRoads are the only road system (BeamNG's own levels use them, and the
  // AI navgraph is built from them). Legacy 'architect' / 'mesh' values from
  // saved settings are treated as 'decal'.
  const includeRoads = roadType !== 'none';
  // the global 30 m holds nothing smaller than tens of metres: small relief by land cover and sharpened OSM cliffs,
  // on unbuilt ground only, before the roads are laid (they level their corridors over it) and before the ground is
  // taken as the level's own (sourceHeightMap). Never on the generated data itself: on the export's copy.
  let fineDetail = null;
  if (shapeDetail && ex.terrainData?.coarseElevation && exportTerrainData.bounds) {
    const cliffLines = (exportTerrainData.osmFeatures || []).filter((f) => f.type === 'cliff').length;
    beginStep('detail', `Adding fine ground detail by land cover${cliffLines ? ` and sharpening ${cliffLines} mapped cliff line${cliffLines === 1 ? '' : 's'}` : ''} (global 30 m terrain)…`);
    await yield_();
    // (changed in place when the export already holds its own copy: no second full-size heightmap on 16k maps)
    const owned = exportTerrainData.heightMap !== ex.terrainData?.heightMap;   // (Vue never proxies typed arrays)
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
      // (a chunk: the survey read once for the whole level, in this chunk's metres)
      lidar = typeof options.levelLidarFor === 'function' ? options.levelLidarFor(options.chunkOffsetM) : await prefetchLidarDecks(exportTerrainData, squareSize, options, (k, n) => report(`Reading measured bridge heights (US lidar survey): node ${k + 1} of ${n}…`, n ? k / n : 0));
    } catch (err) {
      lidar = { skipped: `the survey could not be read (${err?.message || err})` };
    }
    if (lidar?.fromLevel) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: measured bridge heights from the survey read once for the whole level (moved by ${(-(Number(options.chunkOffsetM?.x) || 0)).toFixed(0)}, ${(-(Number(options.chunkOffsetM?.y) || 0)).toFixed(0)} m into this chunk's metres).`);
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
  Object.assign(ex, {
    didCropToSquare, buildingConflicts, bgMask, rawAtWorld, bgAtWorld, keepOutOfBackground, exportTerrainData,
    seamWeightAt, lat, lng, levelDisplayName, levelName, biome, roadRules, resolvedCountry, resolvedRightHandDrive,
    linkRegistry, size, squareSize, halfExtent, worldSize, maxHeight, includeRoads, lidar, sourceHeightMap,
  });
}

export async function exportRoads(ex) {
  const {
    report, yield_, includeRoads, exportTerrainData, squareSize, includeSidewalks, sidewalkStrips, options,
    includeBridges, includeTunnels, includeBuildings, shapingOptions, lidar, rawAtWorld, keepFinalHeights, seamRoads,
    seamWeightAt, levelTunnels,
  } = ex;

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
    if (ex.currentStep?.phase !== 'roads') return null;
    const [text, at] = ROAD_PARTS[key] || [];
    if (text) report(text.replace(/\{(\w+)\}/g, (_, k) => values[k] ?? ''), at + (values.share || 0));
    // (a moment for the line to reach the window, where the export runs on: the generator yields after it already)
    return yield_();
  };
  const decalRoads = includeRoads
    ? await generateDecalRoadsYielding(exportTerrainData, squareSize, yield_, { onStatus: roadPart, levelRoadNodeSpacingM: options.levelRoadNodeSpacingM, raisedFootways: includeSidewalks, sidewalkStrips, junctionMouths: options.junctionMouths, roadsFollowSurvey: options.roadsFollowSurvey !== false, structureSolver: options.structureSolver, includeBridges, includeTunnels, footTunnels: contentOn(options, 'footTunnels'), includeDams: includeBuildings && options.includeDams !== false, includeRailways: options.includeRailways !== false, shaping: shapingOptions, lidar: lidar?.grid ? lidar : null, rawAt: rawAtWorld, keepSeamRoads: keepFinalHeights, seam: seamRoads && seamWeightAt ? { lookup: seamRoads, weightAt: seamWeightAt } : null, levelTunnels, tunnelsOnly: options.tunnelVerdictsOnly === true })
    : [];
  Object.assign(ex, { roadPart, decalRoads });
}
