// The level's files: its data files, the level script, pictures and reports, materials and assets, and the
// zip they are compressed into.
// Stages of the level export (runBeamNGLevelExport in exportBeamNGLevel.js runs them in order). Each takes
// what it needs from the export's shared object and leaves on it what later stages need.
import { getWinterMaterialDefs, isWinter, snowOverSurfaceDefs } from './winterWonderland.js';
import JSZip from 'jszip';
import { precompressZipEntries } from './zipCompress.js';
import { getBuildingMaterialDefs, FACADE_EMISSIVE_FILE } from './beamngBuildings.js';
import { packMaterialDefs, PACK_LEVEL_DIR } from './buildingTexturePack.js';
import { groundUsedSets, groundMeshMaterialDefs } from './groundTexturePack.js';
import { TREE_MIX_CREDIT } from './treeSpecies.js';
import { planSpawnPoints, spawnReportLines } from './spawnPoints.js';
import { renderSpawnPreviews } from './spawnPreview.js';
import { geoToWorldPoint, terrainDrape, terrainGroundAt } from './terrainLookup.js';
import { buildMeshRoads, MESH_ROAD_MATERIAL, MESH_ROAD_MATERIAL_DEF, structureTest } from './meshRoads.js';
import { HERO_ROADS_FILE, HERO_ROADS_LUA } from './heroRoadsLua.js';
import { civilTimeAt } from './timeZone.js';
import { measureStructures, roadLinesFromDecals } from './structures/metrics.js';
import { solvedHeightAt } from './structures/adapters.js';
import { getBiomeRuntimeMaterialDefs } from './beamngRuntimeMaterialCatalog.js';
import { getFuelStationRuntimeMaterialDefs } from './beamngFuelStationMaterials.js';
import { buildIngameProbes } from './ingameProbes.js';
import { getPlazaMaterialDefs } from './plazas.js';
import { checkPavedGround, getSidewalkMaterialDefs, SIDEWALK_MATERIALS } from './beamngSidewalks.js';
import { buildRoadNameZones } from './roadNameZones.js';
import { hitsTunnel } from './beamngTunnels.js';
import { getPowerWireMaterialDefs } from './beamngPropLibrary.js';
import { railMaterialDefs } from './railTrack.js';
import { getGroundCoverProfile, getShapeMaterialDefsForBiome } from './beamngBiomeCatalog.js';
import {
  BEAMNG_EXPORT_SERVICE_LOG, getTerrainHeightAtWorldXY, generatePersistentId, formatBytes, getRegionForCountry,
  getTurnOnRedForCountry,
} from './beamngExportBase.js';
import { exportState } from './beamngExportState.js';
import { getSignRuntimeMaterialDefs } from './beamngStreetFurniture.js';
import { buildParkingMarkings, sampleSiteSpots, siteRotation } from './beamngParking.js';
import { toNDJSON } from './beamngLevelFiles.js';
import { generateTurnArrowDecals, ROAD_ARROW_DECAL_DATA, ROAD_ARROW_MATERIAL } from './beamngTurnArrows.js';
import { buildForestBrushItems } from './beamngVegetation.js';
import { GROUND_ANCHOR_SIZE, GROUND_TEXTURE_REL, MAPNG_GROUND_MODELS } from './beamngGroundModels.js';
import { getBridgeMaterialDefs, getTunnelMaterialDefs } from './beamngStructureModels.js';
import { buildBackdropMaterialDefs } from './beamngBackdrop.js';
import {
  buildBeamNGExportReport, sourceMapData, reportToMarkdown, buildReportJson, SOURCE_DATA_DIR, MAP_DATA_LICENSE,
} from './beamngExportReport.js';
import { streamZipToWritable, generateZipToOPFS } from './beamngLevelZip.js';
import { mapngLevelStamp } from './beamngLevelStamp.js';
import { buildCubemapMaterialDefs } from './beamngLevelAssets.js';
import { usedPavingMaterials } from './beamngDecalRoads.js';

export async function exportLevelData(ex) {
  const {
    beginStep, levelName, yield_, zip, base, barrierFolderItems, signObjects, trafficCalmingObjects, carportObjects,
    garageLightObjects, forestFiles, groundCoverObjects, worldSize, halfExtent, groundAsModels, center, options, sg,
    decalRoads, exportTerrainData, footprint, squareSize, resolvedRightHandDrive, baseTexture, biome, lat, lng,
    treeMix, previewTitle, levelDisplayName, supportsTraffic, resolvedCountry, roadRules, parkingSpots, roadType,
    built, signalControllerDefinitions, roadSurface, includeRoads, managedForestItemData,
  } = ex;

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
  zip.file(`${base}/mapng.json`, JSON.stringify(mapngLevelStamp({ terrainData: ex.terrainData, center, options, levelName, worldSize }), null, 1));

  // The user's spawn and quicktravel points (services/spawnPoints.js), on
  // the roads as drawn now: decks and tunnel roads at their solved heights.
  // Without points the level keeps the automatic spawn exactly as before.
  const solvedSpawnRoads = options.structureSolver === 'v2' && sg?.classes && sg?.profile?.z;
  const tunnelOwners = decalRoads.tunnels?.bySeg;
  const spawnSurfaceAt = solvedSpawnRoads
    ? (cw, x, y) => (cw.tunnel || tunnelOwners?.has?.(cw.owner) ? null : solvedHeightAt(sg, cw.owner, x, y))
    : null;
  // (a chunk: the user's points that lie in its core; the others are their own chunks')
  let spawnPointsIn = options.points;
  if (exportState.chunkOwns && Array.isArray(spawnPointsIn) && spawnPointsIn.length) {
    const all = spawnPointsIn.length;
    spawnPointsIn = spawnPointsIn.filter((p) => { if (!Number.isFinite(p?.lat) || !Number.isFinite(p?.lng)) return false; const [x, y] = geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize); return exportState.chunkOwns(x, y); });
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: ${spawnPointsIn.length} of the level's ${all} spawn and quicktravel point(s) lie in its core; the others are left to their own chunks.`);
  }
  const spawnPlan = planSpawnPoints(spawnPointsIn, {
    bounds: exportTerrainData.bounds,
    // (a shaped level, tiles or a road's corridor: only where its ground is built. Tested against the box alone, a point
    // beside the road but off its corridor was exported, over ground that is not there, though the app's list said
    // "not exported")
    onGround: footprint?.keepSquare ? (x, y) => { const N = footprint.size; return !!footprint.keepSquare(Math.floor(x / squareSize + N / 2), Math.floor(y / squareSize + N / 2)); } : null,
    project: (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize),
    carriageways: decalRoads.carriageways || [],
    groundAt: terrainGroundAt(exportTerrainData, squareSize),
    leftHandTraffic: resolvedRightHandDrive,
    autoSpawn: { position: ex.spawnPosition, rotationMatrix: ex.spawnRotationMatrix },
    // (v2: each road as the solver drew it, decks included; tunnel roads
    // come from today's builder and keep their own heights)
    surfaceAt: spawnSurfaceAt,
  });
  if (spawnPlan.used) {
    // their photos: the base texture round each point (spawnPreview.js); a
    // point whose photo failed shows the level's preview.png
    const shots = await renderSpawnPreviews(ex.texBlob, spawnPlan.previews, {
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
  ex.spawnPosition = spawnPlan.spheres[0].position;
  ex.spawnRotationMatrix = spawnPlan.spheres[0].rotationMatrix;

  zip.file(`${base}/info.json`, JSON.stringify({
    authors: 'mapng',
    biome: biome?.label || biome?.id || 'mapng',
    defaultSpawnPointName: 'spawn_default',
    // (a chunk: how good its automatic spawn is for the level, read and removed by the merge, services/chunkMerge.js;
    // the fallback, on no road, is offered last)
    ...(exportState.chunkOwns ? { mapngSpawnScore: Number.isFinite(ex.spawnScore) ? Math.round(ex.spawnScore * 10) / 10 : 1e9 } : {}),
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
  }
  if (parkingSpots.length) {
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Parking: ${parkingSpots.length} spaces, ${parkingLines.length} stall lines${parkingLines.inStone ? `; ${parkingLines.inStone} left unpainted in car parks laid in stone (their stones take no decals)` : ''}${parkingLines.onDirt ? `; ${parkingLines.onDirt} left unpainted in unpaved car parks (no paint on gravel or dirt)` : ''}.`);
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
  if (exportState.chunkOwns && ex.signalData?.instances) {
    const inst = ex.signalData.instances.filter((i) => Array.isArray(i.pos) && exportState.chunkOwns(i.pos[0], i.pos[1]));
    const seqIds = new Set(inst.map((i) => i.sequenceId).filter(Boolean));
    const sequences = (ex.signalData.sequences || []).filter((q) => seqIds.has(q.id));
    const ctlIds = new Set(inst.map((i) => i.controllerId));
    for (const q of sequences) for (const ph of q.phases || []) for (const c of ph.controllerIds || []) ctlIds.add(c);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: signals keep ${inst.length} of ${ex.signalData.instances.length} instance(s) in its core.`);
    ex.signalData = { ...ex.signalData, instances: inst, sequences, controllers: (ex.signalData.controllers || []).filter((c) => ctlIds.has(c.id)) };
  }
  zip.file(`${base}/signals.json`, JSON.stringify(ex.signalData, null, 2));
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
  Object.assign(ex, { minimapImageRel, skyDate, civilTime, spawnPlan });
}

export async function exportLevelScript(ex) {
  const {
    roadSurface, exportTerrainData, zip, base, levelName, toZipBinary, terBlob, osmDaeBlob, bridgeDaes, railways,
    tunnelDaes, powerWireDaes, backdropDaeBlob,
  } = ex;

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


  const previewData = await toZipBinary(ex.previewBlob);
  const terrainBinaryData = await toZipBinary(terBlob);
  const terrainHeightmapData = await toZipBinary(ex.heightmapBlob);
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
  if (ex.winterLightDaes?.length > 0 || ex.winterIceDaes?.length > 0 || ex.winterDecor?.length > 0) {
    zip.folder(`${base}/map_assets/custom_assets/winter`);
    for (const { key, data } of ex.winterLightDaes || []) zip.file(`${base}/map_assets/custom_assets/winter/lights_${key}.dae`, await toZipBinary(data));
    for (const { key, data } of ex.winterIceDaes || []) zip.file(`${base}/map_assets/custom_assets/winter/ice_${key}.dae`, await toZipBinary(data));
    zip.file(`${base}/map_assets/custom_assets/winter/main.materials.json`, JSON.stringify(getWinterMaterialDefs(), null, 2));
  }
  const backdropDaeData = await toZipBinary(backdropDaeBlob);
  const terrainTextureData = await toZipBinary(ex.texBlob);
  Object.assign(ex, {
    previewData, terrainBinaryData, terrainHeightmapData, osmDaeData, backdropDaeData, terrainTextureData,
  });
}

export function exportPicturesAndReports(ex) {
  const {
    zip, base, previewData, processingLog, decalRoads, bridgeDecks, tunnelList, exportTerrainData, squareSize,
    sidewalks, center, options, contentChoice, contentFilter, baseTexture, includeBuildings, includeBackdrop,
    includeWater, seaLevelOffset, includeNativeBarriers, safeCaps, includeTrees, forestDensity, includeRocks,
    pbrSource, pbrResult, levelName, levelDisplayName, biome, terrainBaseTexSize, worldSize, exportStartedAt,
    effectivePbrSource, waterObjects, barrierObjects, barrierFolderItems, forestPlacements, forestFiles,
    groundCoverObjects, osmDaeBlob, backdropDaeBlob, backdropTextureFiles, backdropDiagnostics, mapngFlagFiles,
    didCropToSquare, spawnPlan, jobLog, buildingReport, buildingConflicts, includeBridges, includeTunnels,
    shapingOptions, shaping, shapeExtras, sg, lakePlan, underDeckBeds, levelledUnderDecks, lidar, bridgeDaes,
    railways, tunnelDaes, tunnelGroups, streetProps, mappedStreetProps, signObjects, trafficSignalObjects,
    streetFurnitureObjects, fuelStationObjects, calming, trafficCalmingObjects, bollardPlacement, curveWarnings,
    sourceOsmFeatures, curbHeightM, underDeck,
  } = ex;

  // ── preview.png ────────────────────────────────────────────────────────────
  zip.file(`${base}/preview.png`, previewData);
  ex.previewBlob = null;

  const reportGeneratedAt = new Date();
  const processingLogSnapshot = ex.currentStep !== null
    ? [
        ...processingLog,
        {
          step: ex.currentStep.step,
          pct: ex.currentStep.pct,
          durationMs: performance.now() - ex.currentStepStartedAt,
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
    originalTerrainData: ex.terrainData,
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
        rawTerrain: !!ex.terrainData?.raw,
        rawAreas: !!ex.terrainData?.generationEdits?.rawAreas,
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
      signalData: ex.signalData,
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
    try { mapData = sourceMapData({ features: sourceOsmFeatures, terrainData: ex.terrainData, center, levelName }); } catch (err) { console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Map data not bundled:`, err?.message || err); }
  }
  if (mapData) {
    const b = ex.terrainData?.bounds || {};
    reportText = reportText.replace(/^- Map data bundled for bug reports[^\n]*$/m, (line) => `${line}: ${mapData.count} features, ${(mapData.bytes / 1048576).toFixed(1)} MB, checksum ${mapData.checksum}, bounds N ${b.north} S ${b.south} E ${b.east} W ${b.west} (in export_report.json; its source: "OSM Request Metadata" below)`);
  }
  const reportMarkdown = reportToMarkdown(reportText);
  zip.file(`${base}/export_report.md`, reportMarkdown);
  let reportJson = null;
  try {
    reportJson = JSON.stringify(buildReportJson({ levelName, center, terrainData: ex.terrainData, osmRequest: ex.terrainData?.osmRequestInfo, options, structureChecks, processingLog: processingLogSnapshot, reportMarkdown, jobLog, mapData }));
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
      spawn: ex.spawnPosition,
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
  Object.assign(ex, {
    structureChecks, reportMarkdown, reportJson, ingameProbes, terrainBinaryPath, terrainHeightmapPath,
    terrainBinaryVirtualPath, terrainHeightmapVirtualPath,
  });
}

export async function exportLevelAssets(ex) {
  const {
    zip, terrainBinaryPath, terrainBinaryData, terrainHeightmapPath, terrainHeightmapData, osmDaeData,
    buildingTileDaes, sidewalksDae, backdropDaeData, mapngFlagFiles, base, levelName, includeRoads, sidewalkLook,
    backdropTextureFiles, toZipBinary, backdropMaterialNames, biome, linkRegistry, signObjects, fuelStationObjects,
    useUniversalCubemap, cubemapFiles, groundAsModels, terrainTextureData, pbrResult, worldSize, size,
    terrainBinaryVirtualPath, terrainHeightmapVirtualPath,
  } = ex;

  // ── art/terrains/terrain.ter ───────────────────────────────────────────────
  zip.file(terrainBinaryPath, terrainBinaryData);

  // ── art/terrains/terrain.terrainheightmap.png ─────────────────────────────
  // Grayscale heightmap used by BeamNG's terrain system and World Editor.
  // Export at full terrain resolution so packaged heightmap dimensions match .ter.
  zip.file(terrainHeightmapPath, terrainHeightmapData);
  ex.heightmapBlob = null;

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
      // The optional texture pack: the sets this level's buildings use, copied into the level (it never depends on
      // another mod), and their materials. The files come from where Generate put them: nothing is downloaded here.
      const pack = ex.options.buildingTexturePack || null;
      const packUsed = Object.keys(ex.buildingReport?.stats?.packSets || {}).filter((id) => pack?.sets?.[id]).sort();
      // (and the ground sets the squares and paved streets took: copied with them, their materials with the sidewalks')
      const groundUsed = groundUsedSets(); const groundIds = Object.keys(groundUsed).filter((id) => pack?.sets?.[id] && !packUsed.includes(id)).sort();
      let packBytes = 0; const packMissing = [];
      if (pack && (packUsed.length || groundIds.length)) {
        for (const id of [...packUsed, ...groundIds]) {
          for (const f of pack.sets[id].files) {
            const bytes = await pack.getFile(f.name);
            if (!bytes) { packMissing.push(f.name); continue; }
            zip.file(`${base}/${PACK_LEVEL_DIR}/${f.name}`, bytes); packBytes += bytes.byteLength ?? bytes.length ?? 0;
          }
        }
        console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Building texture pack (${pack.quality || '?'}, version ${pack.version || '?'}): ${packUsed.length} of ${Object.keys(pack.sets).length} set(s) used by this level's buildings (${packUsed.map((id) => `${id} x${ex.buildingReport.stats.packSets[id]}`).join(', ')}); ${(packBytes / 1048576).toFixed(1)} MB of textures copied into the level. Ground: ${groundIds.length ? groundIds.map((id) => `${id} (${pack.sets[id].family}) x${groundUsed[id]}`).join(', ') : 'no set taken (no paved square or street, or the game\'s own kept)'}.`);
        if (packMissing.length) console.error(`${BEAMNG_EXPORT_SERVICE_LOG} Building texture pack: ${packMissing.length} file(s) were not in the downloaded pack and are missing from the level (the game shows "NO TEXTURE" on them): ${packMissing.join(', ')}.`);
      } else console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Building texture pack: ${pack ? 'on, but no building of this level takes a set from it' : 'off (the game\'s own building materials only)'}.`);
      zip.file(`${base}/map_assets/custom_assets/osm_objects/main.materials.json`, JSON.stringify({
        osm_object: {
          class: 'Material',
          name: 'osm_object',
          mapTo: 'osm_object',
          annotation: 'BUILDINGS',
          Stages: [{ diffuseColor: [1, 1, 1, 1], vertColor: true }],
          translucentBlendOp: 'None',
        },
        ...(pack ? packMaterialDefs(`/levels/${levelName}/${PACK_LEVEL_DIR}`, packUsed, pack.sets) : {}),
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
    if (sidewalksDae || includeRoads) zip.file(`${base}/map_assets/custom_assets/sidewalks/main.materials.json`, JSON.stringify((() => {
      const defs = { ...getSidewalkMaterialDefs({ look: sidewalkLook }), ...getPlazaMaterialDefs(), ...groundMeshMaterialDefs() };
      if (!isWinter(ex.options)) return defs;
      // (Winter Wonderland: the sidewalks' slabs, the corner fills and the squares' paving under trodden snow)
      const snowed = snowOverSurfaceDefs(defs, [SIDEWALK_MATERIALS.slab, SIDEWALK_MATERIALS.paved, ...Object.keys(getPlazaMaterialDefs())]);
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Winter Wonderland, sidewalks and squares: ${snowed.snowed} material(s) of the sidewalk models written as trodden snow (slabs, corner fills, the squares' paving; ground model SNOW_PACKED); curbs, piers' wood and gangways keep their own.`);
      return snowed;
    })(), null, 2));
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
  ex.texBlob = null;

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
}

export async function exportCompress(ex) {
  const {
    beginStep, zipEntries, zipTotalBytes, yield_, levelName, zip, zipCompressor, report, entryCost, zipTotalCost,
    zipEntryBytes, options, finishProcessingLog, onProgress, exportT0, processingLog, structureChecks, ingameProbes,
    keepFinalHeights, exportTerrainData, decalRoads, reportMarkdown, reportJson, reusedSteps, terLayerMap, pbrResult,
  } = ex;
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
  ex.lastPct = 100;
  onProgress?.({ step: 'Done', pct: 100, elapsedMs: performance.now() - exportT0, completed: processingLog[processingLog.length - 1] ?? null });
  if (exportState.chunkZAdjust?.moves) { const m = exportState.chunkZAdjust.moves; console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: where the seam blend moved the ground by over 5 cm, ${m.ground} road node(s) and object(s) on the ground moved with it, ${m.part} near it moved in part, ${m.off} off the ground (tunnels, decks, structures) kept their heights.`); }
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Completed exportBeamNGLevel`);
  return {
    blob: zipBlob, filename: `${levelName}.zip`, structureChecks, ingameProbes,
    // (a chunk: its final heights for its neighbours' seams, services/chunkedExport.js)
    ...(keepFinalHeights ? { finalHeights: Float32Array.from(exportTerrainData.heightMap), finalMinHeight: exportTerrainData.minHeight, finalRoads: decalRoads?.seamRoads || [], finalRivers: ex.finalRivers || [],
      // (and its material layers, holes 255, with their names: the merge writes the level's one terrain from them,
      // services/levelTerrain.js; the layers as the chunk's terrain would hold them, rows from the south)
      finalLayers: terLayerMap || null, finalMaterialNames: pbrResult?.materialNames || null } : {}),
    // (the level's reports for the "done" window, read there without opening the zip again: export_report.md, and
    // export_report.json with the map data, for "Save report")
    report: reportMarkdown,
    reportJson,
    // (for the export history: each step's time, and the steps reused from the last export)
    steps: processingLog.map((e) => ({ step: e.step, ms: Math.round(e.durationMs) })),
    reused: [...reusedSteps],
  };
}
