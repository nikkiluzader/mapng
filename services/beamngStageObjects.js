// The object stages: street props, water, barriers and street furniture, vegetation and the bundled assets.
// Stages of the level export (runBeamNGLevelExport in exportBeamNGLevel.js runs them in order). Each takes
// what it needs from the export's shared object and leaves on it what later stages need.
import { isWinter, waterFreezes, iceSheetQuads, LAKE_ICE_MATERIAL, planWinterDecor, treeLightStrips, parapetLightStrips, winterHash, TREE_LIGHT_MAX_H_M, TREE_LIGHT_SHARE, TREE_LIGHT_ROAD_M, TREE_LIGHT_CAP } from './winterWonderland.js';
import { levelLatLng } from './mapFrame.js';
import { inFootprint } from './batchShape.js';
import { damGuardrails } from './dams.js';
import { buildLevelCrossingMeshes } from './levelCrossingBarriers.js';
import { planStepFlights, buildStepFlightMeshes, stepWidth } from './stepFlights.js';
import { planCarports } from './beamngCarports.js';
import { placeTrafficCalming } from './trafficCalming.js';
import { placeBollards } from './bollards.js';
import { tunnelDryZones, tunnelsBelow, hasInlandBelowSea } from './beamngWaterClip.js';
import { placeCurveWarnings } from './curveWarningSigns.js';
import { treeItemHeight, treeItemLowReach, treeItemTrunkReach, slimmerTreeItem, treeItemCrown } from './beamngTrees.js';
import { openWaterAtEdge, landCoverAt, WC } from './worldCover.js';
import { planQuayWalls, buildQuayWallMesh } from './quayWalls.js';
import { placeBoats } from './boats.js';
import { backdropHeightSampler, planBackdropWater, insidePart } from './backdropWater.js';
import { geoToWorldPoint, terrainDrape, terrainGroundAt } from './terrainLookup.js';
import { part } from './tagModels.js';
import { fillRows, rowDirection } from './areaRows.js';
import { buildPlatformMeshes } from './platforms.js';
import { wingWallRuns, buildWingWallMesh } from './structures/wingWalls.js';
import { buildMonumentMeshes, monumentKind, monumentHeight } from './monuments.js';
import { buildMiniRoundaboutMeshes, miniRoundaboutDiameter } from './miniRoundabouts.js';
import { appendAll } from './keepInPlace.js';
import { buildRoadSignProps } from './roadSigns.js';
import { buildSnowGround } from './osmTerrainMaterials.js';
import {
  buildPlazaMeshes, courtyardPathHalf, courtyardPaved, isCourtyard, isPavedLot, isPlaza, unpavedSurface, plazaSurface,
  PLAZA_MATERIAL, plazaTileM,
} from './plazas.js';
import { buildWheelStops } from './beamngParking.js';
import { cornerPatches, buildWallDeckMesh, gutterLines } from './beamngSidewalks.js';
import { placeStreetProps, hash01 as propHash, roadsidePolesRegion } from './streetProps.js';
import { alongDeck } from './beamngBridges.js';
import { galleryRoofHalf } from './beamngTunnels.js';
import { PROP_HYDRANT, PROP_BINS, PROP_SHAPES, US_SIGN_SHAPES, CARPORT_SHAPE } from './beamngPropLibrary.js';
import { buildCarriagewayIndex, carriagewaysAt, isOnOtherCarriageway } from './roadMarkingCuts.js';
import { buildBeamNGSignalExportBundle } from './beamngSignals.js';
import { fastHypot } from './fastMath.js';
import {
  roundTo, BEAMNG_EXPORT_SERVICE_LOG, getTerrainHeightAtWorldXY, generatePersistentId, rotationMatrixFromYaw,
  pointInRings,
} from './beamngExportBase.js';
import { exportState } from './beamngExportState.js';
import {
  buildSeaBlockObjects, buildSeaLevelWaterPlane, buildWaterBlockObjects, buildRiverObjects, buildPoolWaterObjects,
  STILL_WATER_LOOKS,
} from './beamngWaterObjects.js';
import { pavingOf, isRaisedBuildingPart, GUTTER_WIDTH_M, GUTTER_MATERIAL } from './beamngRoadStyles.js';
import { makeRoadDecal } from './beamngRoadNodes.js';
import {
  collectMappedStreetProps, isUndergroundWater, buildTrafficSignalObjects, buildStreetFurnitureObjects,
  deckRoadsForLamps, sportsLightObjects, buildFuelStations,
} from './beamngStreetFurniture.js';
import {
  isBridgeRoad, getMarkingStyle, SURFACE_RANK, CORNER_JUNCTION_REACH_M, surfaceKeyOf, surfaceLook,
} from './beamngRoadLayers.js';
import { WATERWAY_HALF_M } from './beamngWaterLookup.js';
import { QUAY_TOWN_REACH_M, QUAY_PATH_CLASSES, QUAY_GREEN } from './beamngBridgeGrading.js';
import { buildDeckPaths } from './beamngJunctionPaint.js';
import {
  gateWaysOf, buildCloudObjects, buildNativeBarrierObjects, buildBarrierFolderItems,
} from './beamngBarriers.js';
import {
  UNDERWATER_ROAD_M, buildClearanceIndex, buildForestPlacements, MAPPED_TREE_PLACEMENTS, MAPPED_TREE_OVER_EDGE_M, VEGETATION_CLEAR_LOW_M, VEGETATION_CLEAR_REACH_PAD_M, VEGETATION_CLEAR_TREE_M,
  serializeForestFiles, buildGroundCoverObjects, cloneManagedItemData,
} from './beamngVegetation.js';
import { generatePowerWireDAEs, generateSidewalkTileDAEs, settleSigns, generateWinterLightDAEs } from './beamngModelFiles.js';
import { buildingTileSize } from './beamngBuildingModels.js';
import { findHighestTerrainPoint } from './beamngLidarDecks.js';
import { loadMapngFlagAsset, loadMapngCubemapAsset } from './beamngLevelAssets.js';
import { wingWallSameRoad } from './beamngDecalRoads.js';
import { GRASS_CLUMP_CULL_M, GRASS_CLUMP_BUDGET, GRASS_CLUMP_MAX_INSTANCES, clumpDetailPx, densifyKind, clumpKindsFromGroundCover, generateClumpDAE, clumpPlacements, clumpItemData, clumpMaterialDefs, roadDistanceGrid } from './grassClumps.js';
import { getBiomeRuntimeMaterialDefs } from './beamngRuntimeMaterialCatalog.js';

export async function exportStreetProps(ex) {
  const {
    beginStep, yield_, exportTerrainData, squareSize, includeRoads, groundCarriageways, sidewalks, center, underDeck,
    built, onRailBed, decalRoads, baseTexture,
  } = ex;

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
    buildBeamNGSignalExportBundle(exportTerrainData, squareSize, {
      // (signal poles off every road as built: the carriageways as drawn, junction surfaces and turn lanes included)
      isOnRoad: (() => { const index = buildCarriagewayIndex(groundCarriageways); return (x, y) => isOnOtherCarriageway(index, x, y, 0.6, () => false); })(),
    }); ex.signalData = signalData;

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
  Object.assign(ex, {
    mappedStreetProps, streetProps, powerWireDaes, signalControllerDefinitions, signalProps, calming, carportObjects,
    trafficCalmingObjects, curveWarnings, supportsTraffic, baseTextureName,
  });
}

export async function exportWater(ex) {
  const {
    beginStep, includeWater, yield_, tunnelList, exportTerrainData, seaLevelOffset, sourceHeightMap, seaFloor,
    squareSize, biome, lakePlan, includeBackdrop, backdropHeights, options, bgMask, built, includeBuildings,
    riverRoads, riverPlan,
  } = ex;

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
  // (Winter Wonderland: still water frozen over. Its blocks become a sheet of ice to drive on, winterWonderland.js;
  // rivers, lagoons and the sea stay open.)
  let lakeBlocks = includeWater ? buildWaterBlockObjects(exportTerrainData, squareSize, biome, waterStats.lakes, dryZones, lakePlan) : [];
  let winterIceDaes = [];
  if (isWinter(exportTerrainData) && includeWater) {
    const frozen = lakeBlocks.filter((o) => waterFreezes(o.__tile?.kind));
    const open = lakeBlocks.length - frozen.length;
    if (frozen.length) {
      const quads = iceSheetQuads(frozen.map((o) => o.__tile));
      winterIceDaes = generateWinterLightDAEs(quads, { material: LAKE_ICE_MATERIAL, nodeName: 'winter_ice' });
      lakeBlocks = lakeBlocks.filter((o) => !waterFreezes(o.__tile?.kind));
      const kinds = {}; for (const o of frozen) kinds[o.__tile.kind] = (kinds[o.__tile.kind] || 0) + 1;
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Winter Wonderland, frozen water: ${frozen.length} still water tile(s) (${Object.entries(kinds).map(([k, n]) => `${n} ${k}`).join(', ')}) as ${quads.length} sheet(s) of ice in ${winterIceDaes.length} model tile(s), their WaterBlocks left out; ${open} tile(s) of rivers and lagoons stay open, as do the sea, the river ribbons, pools and fountains.`);
    } else console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Winter Wonderland, frozen water: no still water to freeze (${lakeBlocks.length} lake tile(s), all rivers or lagoons); the sea and the rivers stay open.`);
  } else if (isWinter(exportTerrainData)) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Winter Wonderland, frozen water: inland water is off in What to build, nothing to freeze.`);
  ex.winterIceDaes = winterIceDaes;
  const waterObjects = [
    ...(built('sea') ? seaObjects : []),
    ...(includeBuildings ? buildPoolWaterObjects(exportTerrainData, squareSize, biome, waterStats.pools) : []),
    ...(includeWater
      ? [
          ...lakeBlocks,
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
    {
      const L = waterStats.lakes;
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Lake tiles at tunnels: ${dryZones.length} dry zone(s) from ${tunnelList.length} tunnel(s); ${L.splitForTunnels ?? 0} extra piece(s) from cutting tiles where a zone crosses them, ${L.clippedOverTunnels ?? 0} held over a tube's roof, ${L.droppedOverTunnels ?? 0} left out (water that would stand in a trench or a tube; water well under a tunnel's road is left whole)${L.droppedAt?.length ? `: ${L.droppedAt.join('; ')}` : ''}.`);
    }
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Lake blocks: water out to the bank on ${waterStats.lakes.fringeCells ?? 0} cell(s) of ground at a lake's own height past its mapped outline (within 30 m, closed in by a bank); ${waterStats.lakes.fringeOpen ?? 0} cell(s) of level ground running on left dry (the outline kept there); ${waterStats.lakes.bigBlocks ?? 0} block(s) placed biggest first.`);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Water: ${waterStats.lakes.tiles ?? 0} lake tiles in ${waterStats.lakes.lakes ?? 0} lakes (${waterStats.lakes.riverAreas ?? 0} of them wide or tidal rivers), ${waterStats.rivers.pieces ?? 0} rivers; left out ${waterStats.rivers.dry ?? 0} dry washes, ${waterStats.rivers.underground ?? 0} culverts, ${waterStats.rivers.otherKinds ?? 0} drains/ditches, ${waterStats.lakes.dry ?? 0} dry lakes; ${waterStats.rivers.cutAtRoads ?? 0} cut at roads.`);
  }
  const cloudObjects = buildCloudObjects(biome);
  Object.assign(ex, { waterObjects, cloudObjects });
}

export async function exportFurniture(ex) {
  const {
    beginStep, report, yield_, groundWithRings, exportTerrainData, groundCarriageways, squareSize,
    includeNativeBarriers, biome, underDeck, onRailBed, bridgeDecks, buildingReport, decalRoads, sidewalks, sidewalkLook,
    includeRoads, built, railways, sg, shaping, worldSize, base, zip, toZipBinary, zipCompressor, calming,
    curveWarnings, signalProps, includeBridges, streetProps, seaLevelOffset, keepOutOfBackground, includeTrees,
    includeRocks,
  } = ex;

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
  const furniturePart = async (key) => { const [text, at] = FURNITURE_PARTS[key] || []; if (text && ex.currentStep?.phase === 'furniture') { report(text, at); await yield_(); } };
  await furniturePart('barriers');
  await yield_();
  const onDrawnRoad = buildClearanceIndex(groundWithRings.map((cw) => ({ points: cw.nodes, half: cw.half, halfAt: cw.halfAt })));
  const gateWays = gateWaysOf(exportTerrainData, groundCarriageways, squareSize);
  // (roads only painted on the terrain count too: a leaf stood in a divided entrance's other lane)
  const onAnyWay = buildClearanceIndex(gateWays.map((w) => ({ points: w.pts, half: w.half })));
  const barrierObjects = includeNativeBarriers
    ? buildNativeBarrierObjects(exportTerrainData, squareSize, biome, {
      skipAt: (x, y, z) => onDrawnRoad(x, y, 0.3) || underDeck(x, y, z - 1, z + 2),
      // (a wall or fence piece that reaches across a drawn track: left out, as one on a drawn road is. A wall mapped
      // along a street over the tracks follows the ground down into their cutting and stood across the rails; a fence
      // beside the line, a few metres off, never reaches the bed and stays)
      skipSpanAt: (ax, ay, bx, by) => {
        for (let k = 0; k <= 6; k++) { const f = k / 6; if (onRailBed(ax + (bx - ax) * f, ay + (by - ay) * f, 0.2)) return true; }
        return false;
      },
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
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Barriers: ${includeNativeBarriers ? `${barrierObjects.length} object(s)${models ? ` (${models})` : ''}${barrierObjects.gateStats?.length ? `; open gates and openings: ${barrierObjects.gateStats.map(([k, v]) => `${v} ${k}`).join(', ')}` : ''}; ${barrierObjects.acrossTrack || 0} piece(s) left out where they reached across a drawn railway track` : 'none (the game\'s barrier models are switched off for this export)'}.`);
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
      // (Winter Wonderland: the corners snowed over as the roads are)
      const { material, textureLength } = isWinter(exportTerrainData) ? { material: 'mapng_road_snow', textureLength: 18 } : surfaceLook(key === 'unpaved' ? 'asphalt' : key);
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
      // (a square mapped as a multipolygon: its inner rings stay unpaved, the lawn or the basin it was drawn round)
      .map((f) => ({ ring: f.geometry.map(toW), holes: (f.holes || []).filter((h) => h?.length >= 4).map((h) => h.map(toW)), surface: plazaSurface(f.tags.surface) }));
    // car parks laid in stone or brick: paved as the squares are (isPavedLot; asphalt and concrete ones stay painted)
    const allParking = (exportTerrainData.osmFeatures || []).filter((f) => f.tags?.amenity === 'parking' && f.geometry?.length >= 4);
    const pavedLots = allParking.filter(isPavedLot);
    for (const f of pavedLots) squares.push({ ring: f.geometry.map(toW), holes: (f.holes || []).filter((h) => h?.length >= 4).map((h) => h.map(toW)), surface: plazaSurface(f.tags.surface), lot: true });
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Car parks laid in stone or brick: ${pavedLots.length} of ${allParking.length} mapped car park(s) paved in their surface like a square${pavedLots.length ? ` (${[...new Set(pavedLots.map((f) => f.tags.surface))].join(', ')})` : ''}; the rest (asphalt, concrete, gravel, untagged, decks and garages) left to the ground's paint or their building.`);
    const squareCount = squares.length - pavedLots.length;
    const fromRelations = allSquares.filter((f) => String(f.id).startsWith('rel_')).length;
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Pedestrian squares: ${squareCount} paved in their surface (${fromRelations} of the mapped ones a multipolygon, ${squares.reduce((n, q) => n + (q.holes?.length || 0), 0)} hole(s) kept open); ${unpavedSquares.length} mapped unpaved left as ground${unpavedSquares.length ? ` (${[...new Set(unpavedSquares.map((f) => f.tags.surface))].join(', ')})` : ''}.`);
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
        roads: groundCarriageways.map((cw) => ({ nodes: cw.nodes, half: cw.half, halfAt: cw.halfAt })),
        // (the water drawn inside a square: not paved; beamngWater.js isLakeWater's kinds and the rest drawn as areas)
        water: (exportTerrainData.osmFeatures || [])
          .filter((f) => f.type === 'water' && f.geometry?.length > 3 && !f.tags?.waterway)
          .map((f) => f.geometry.map(toW)),
      });
      appendAll(sidewalks.meshes, plazas.meshes);
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Plazas left out: ${plazas.leftOut.small} too small (a mapped area under ${plazas.minM2.mapped} m², a courtyard between buildings under ${plazas.minM2.courtyard} m²), ${plazas.leftOut.big} over ${plazas.maxM2} m² (left to the terrain's paint), ${plazas.leftOut.cut} with nothing left once cut round the roads, buildings and water on them; ${plazas.smallLaid} mapped area(s) under ${plazas.minM2.courtyard} m² laid (left out before 2026-12-14).`);
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Plazas: ${plazas.count - plazas.lots} of ${squares.length - pavedLots.length} pedestrian square(s) and courtyard(s) and ${plazas.lots} of ${pavedLots.length} stone car park(s) paved (each car park cut round the squares it overlaps), ${plazas.triangles} triangles; ${plazas.waterCut} cut round the water drawn inside them; cut back along the drawn edge of ${groundCarriageways.length} road surface(s), ${groundCarriageways.filter((cw) => cw.halfAt).length} of them changing width along the way (cut node by node, not by their widest width).`);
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
  // wheel stops in the bays of unpaved car parks (no lines on gravel or dirt; beamngParking.js buildWheelStops)
  ex.parkingStopObjects = includeRoads ? buildWheelStops(ex.parkingSpots || [], exportTerrainData, squareSize) : [];
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Wheel stops: ${ex.parkingStopObjects.length} in the bays of unpaved car parks (the game's 2 m concrete kerb module at 1.8 m; paved car parks have painted lines instead).`);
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
  if (includeRoads && shaping.bridges !== false && Array.isArray(sidewalks.meshes) && exportTerrainData.heightMap !== ex.terrainData?.heightMap) {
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
      surveyAt: (x, y) => getTerrainHeightAtWorldXY(x, y, ex.terrainData, squareSize),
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
    // (the snow rule the ground and the roads' snow go by: stakes along the roads inside it)
    snowLand: buildSnowGround(exportTerrainData, exportTerrainData.width * squareSize, { permanentOnly: true }),   // (stakes: the mountains' snow only, not Winter Wonderland's)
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
  Object.assign(ex, {
    barrierObjects, barrierFolderItems, sidewalkTileDaes, sidewalksDae, signObjects, trafficSignalObjects,
    streetFurnitureObjects, bollardPlacement, fuelStationObjects, fuelStationFacilities, plants,
  });
}

export async function exportVegetation(ex) {
  const {
    beginStep, plants, yield_, includeTrees, requestedTreeMix, exportTerrainData, includeRocks, squareSize,
    forestDensity, options, seaLevelOffset, lakePlan, groundCarriageways, includeWater, biome, groundWithRings,
    decalRoads, sidewalks, railways, built, center, bgAtWorld, streetFurnitureObjects, underDeck, mappedStreetProps,
    streetProps, footprint, groundAsModels,
  } = ex;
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
    ? (requestedTreeMix !== undefined ? requestedTreeMix : (exportTerrainData.treeSpeciesMix ?? ex.terrainData.treeSpeciesMix ?? null))
    : null;
  if (includeTrees) {
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Tree species: ${treeMix
      ? `${Object.entries(treeMix.shares).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(', ')} (from ${treeMix.records} tree records nearby)`
      : 'no local records, the regional climate rule decides'}.`);
  }
  const forestPlacements = (includeTrees || includeRocks)
    ? await buildForestPlacements(exportTerrainData, squareSize, {
      includeTrees, includeRocks, treeMix, forestDensity, winter: isWinter(exportTerrainData), treeKindsOff: options?.treeKindsOff, treeSwaps: options?.treeSwaps, treeModelsOff: options?.treeModelsOff,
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
    ...groundWithRings.map((cw) => ({ points: cw.nodes, half: cw.half, halfAt: cw.halfAt })),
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
  // (the roads' driving surfaces alone, for the mapped trees standing on one; built at the first mapped tree)
  let onDriving = null;
  let vegetationCleared = 0; const mappedStanding = { road: 0, deck: 0, slimmer: 0, sprawling: 0, onAsphalt: 0 };
  // (how many the model's own reach kept back where the plain margin would have let them stand, by model; the widest)
  const reachCleared = new Map(); let reachWidest = 0; let reachUnread = 0;
  const swaps = [];   // mapped trees by a road drawn as a slimmer model of their kind: [placement, new type]
  for (const [type, list] of forestPlacements) {
    const margin = (treeItemHeight(type) ?? 10) < 4 ? VEGETATION_CLEAR_LOW_M : VEGETATION_CLEAR_TREE_M;
    const lowReach = treeItemLowReach(type);
    const trunkReach = treeItemTrunkReach(type);
    if (lowReach == null && list.length) reachUnread++;
    // (a tree's own height under a deck: a 20 m tree under a 15 m deck grew
    // up through its road)
    const reach = Math.max(12, (treeItemHeight(type) ?? 10) + 1);
    const kept = [];
    for (let i = 0; i < list.length; i++) {
      if ((i & 4095) === 0) await tick();
      const { pos: [x, y, z] } = list[i];
      // (a mapped tree's point on a road's driving surface: it stays there too. Every natural=tree node is built at
      // its exact place, none moved or left out for a road: the user's decision, 2026-12-12; counted for the log)
      if (MAPPED_TREE_PLACEMENTS.has(list[i])) {
        onDriving ||= buildClearanceIndex(groundWithRings.map((cw) => ({ points: cw.nodes, half: cw.half, halfAt: cw.halfAt })));
        if (onDriving(x, y, 0)) mappedStanding.onAsphalt++;
      }
      // (the model's own low reach at this placement's scale: its roots and low boughs stay off the surface too)
      const own = lowReach != null ? lowReach * (list[i].scale ?? 1) + VEGETATION_CLEAR_REACH_PAD_M : 0;
      // (a tree OSM maps by itself stands where it is mapped, on a sidewalk, by a kerb or under a deck: beamngVegetation.js
      // MAPPED_TREE_PLACEMENTS; only where there is no ground, bgAtWorld, it goes. A street tree's crown over the kerb is
      // as it should be; one whose trunk, roots or boughs below 2 m reach more than MAPPED_TREE_OVER_EDGE_M over a
      // driving surface is drawn as the model of its kind nearest in height that keeps within it, or the slimmest)
      if (MAPPED_TREE_PLACEMENTS.has(list[i])) {
        if (bgAtWorld(x, y)) continue;
        if (clearOf(x, y, margin)) mappedStanding.road++; else if (underDeck(x, y, z, z + reach)) mappedStanding.deck++;
        if (trunkReach != null) {
          const ownTrunk = trunkReach * (list[i].scale ?? 1);
          const near = onDriving.nearest(x, y, ownTrunk);
          const room = near ? near.d - near.half + MAPPED_TREE_OVER_EDGE_M : Infinity;
          if (ownTrunk > room) {
            const pick = slimmerTreeItem(type, list[i].scale ?? 1, room);
            if (pick) { swaps.push([list[i], pick]); mappedStanding.slimmer++; if (!pick.fits) mappedStanding.sprawling++; continue; }
            mappedStanding.sprawling++;
          }
        }
        kept.push(list[i]); continue;
      }
      if (underDeck(x, y, z, z + reach) || bgAtWorld(x, y)) continue;
      if (clearOf(x, y, margin)) continue;
      if (own > margin && clearOf(x, y, own)) { reachCleared.set(type, (reachCleared.get(type) || 0) + 1); reachWidest = Math.max(reachWidest, own); continue; }
      kept.push(list[i]);
    }
    vegetationCleared += list.length - kept.length;
    if (kept.length) forestPlacements.set(type, kept);
    else forestPlacements.delete(type);
  }
  // (the swapped mapped trees join their new model's list after the pass: none is looked at twice)
  for (const [placement, pick] of swaps) {
    placement.type = pick.type; placement.scale = roundTo(pick.scale, 6);
    if (!forestPlacements.has(pick.type)) forestPlacements.set(pick.type, []);
    forestPlacements.get(pick.type).push(placement);
  }
  vegetationCleared -= swaps.length;
  const reachTotal = [...reachCleared.values()].reduce((n, c) => n + c, 0);
  if (vegetationCleared) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Vegetation: ${vegetationCleared} placement(s) kept off roads, sidewalks and bridges.`);
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Vegetation by roads: every model keeps its own low reach (roots, trunk and boughs below 4.5 m, measured from its mesh, at the placement's scale) plus ${VEGETATION_CLEAR_REACH_PAD_M} m off roads, sidewalks and railways, never less than ${VEGETATION_CLEAR_TREE_M} m (${VEGETATION_CLEAR_LOW_M} m for plants under 4 m): ${reachTotal} of the placements kept off stood clear of the plain margin but would have reached over the surface${reachTotal ? ` (widest clearance ${reachWidest.toFixed(1)} m; ${[...reachCleared.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([t, c]) => `${t}: ${c}`).join(', ')})` : ''}${reachUnread ? `; ${reachUnread} model(s) with no measured reach keep the plain margin` : ''}.`);
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Mapped trees left where they are mapped though an unmapped tree would go: ${mappedStanding.road} on or by a road, sidewalk or railway, ${mappedStanding.deck} under a bridge deck; ${mappedStanding.slimmer} drawn as a slimmer model of their kind (their own reached more than ${MAPPED_TREE_OVER_EDGE_M} m over a driving surface below 2 m: trunk, roots, boughs on the ground), ${mappedStanding.sprawling} of those and of the rest still reaching over it (no model of the kind keeps within it there). Mapped on a road's driving surface: ${mappedStanding.onAsphalt}, built there all the same (no mapped tree is moved or left out for a road).`);
  forestPlacements.mappedStanding = mappedStanding;
  forestPlacements.roadReach = { cleared: reachTotal, widest: reachWidest, unread: reachUnread };
  // Hydrants and bins (mapped + generated) as Forest items: instanced and
  // cheap, and their orientation does not matter.
  const propHalf = (ex.terrainData.width * squareSize) / 2;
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
  if (groundAsModels && built('groundCover')) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Ground cover: no GroundCover objects (the ground is models; GroundCover grows on TerrainBlock layers only): its grass is placed as Forest clumps instead (below).`);
  const managedForestItemData = cloneManagedItemData(Array.from(forestPlacements.keys()), biome);
  // grass on models (services/grassClumps.js): the ground cover a terrain level gets, as Forest clumps. On by default
  // where the ground is models (an option, and always for a shaped level) and grass is built; grassClumps sets the
  // budget in clumps per m² (0: none), and also adds clumps to a terrain level when asked.
  let grassClumps = null;
  const clumpAsked = options?.grassClumps;
  const clumpBudget = !built('groundCover') || !includeTrees ? 0
    : clumpAsked != null && clumpAsked !== '' ? Math.max(0, Number(clumpAsked) || 0)
      : groundAsModels ? GRASS_CLUMP_BUDGET : 0;
  if (groundAsModels && !clumpBudget) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Grass clumps: none (${!built('groundCover') ? 'grass is off in What to build' : !includeTrees ? 'trees and plants are off' : 'grassClumps is 0'}); the model ground has no 3D grass.`);
  if (clumpBudget > 0) {
    const c0 = performance.now();
    const covers = groundAsModels || !groundCoverObjects.length ? buildGroundCoverObjects(exportTerrainData, squareSize, true, biome) : groundCoverObjects;
    const kinds = clumpKindsFromGroundCover(covers);
    const placed = clumpPlacements(exportTerrainData, squareSize, {
      layerMap: ex.terLayerMap, materialNames: ex.pbrResult?.materialNames, kinds, budget: clumpBudget, keepSquare: footprint?.keepSquare || ex.groundKeepSquare || null,
      // (for a level the instance cap would leave bare: the grass along the roads first, grassClumps.js)
      roadDist: roadDistanceGrid(groundWithRings.map((cw) => ({ points: cw.nodes, half: cw.half })), exportTerrainData.width, exportTerrainData.height, squareSize),
    });
    const used = placed.files.filter((f) => f.count > 0);
    const daes = [];
    for (const f of used) {
      f.kind = densifyKind(f.kind, placed.scale);
      const dae = await generateClumpDAE(f.kind);
      daes.push({ name: f.kind.name, data: dae.data });
      forestFiles.push({ path: `forest/${f.kind.name}.forest4.json`, contents: f.lines });
      managedForestItemData[f.kind.name] = { ...clumpItemData(f.kind, ex.levelName), persistentId: generatePersistentId() };
      f.triangles = dae.triangles;
    }
    grassClumps = { daes, materialDefs: clumpMaterialDefs(used.map((f) => f.kind), getBiomeRuntimeMaterialDefs(biome)) };
    const total = used.reduce((a, f) => a + f.count, 0); const bytes = used.reduce((a, f) => a + f.lines.length, 0);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Grass clumps: ${total} Forest instance(s) of ${used.length} kind(s) from ${covers.length} ground cover(s) (${kinds.length} type(s) with a layer), on ${placed.squares} square(s) of their layers; ${clumpBudget}/m² asked${placed.capped ? `, held to ${placed.perM2.toFixed(3)}/m² on average by the ${GRASS_CLUMP_MAX_INSTANCES} instance cap (fewer, fuller clumps)${placed.near ? `: along the roads first, ${placed.near.perM2.toFixed(3)}/m² within ${placed.near.bandM} m of a road's edge (${placed.near.squares} square(s)), ${placed.near.restPerM2.toFixed(4)}/m² on the rest` : ''}` : ''}, ${(100 * placed.scale).toFixed(1)}% of a terrain level's ${placed.fullPerM2.toFixed(2)} clumps/m² there${placed.near ? ' (by the roads)' : ''}; no collision, each kind culled at its own size on screen (~${GRASS_CLUMP_CULL_M} m away); ${(bytes / 1e6).toFixed(1)} MB of placements; ${((performance.now() - c0) / 1000).toFixed(1)} s.`);
    for (const f of placed.files) console.log(`${BEAMNG_EXPORT_SERVICE_LOG}   ${f.kind.name}: ${f.count} on ${f.kind.layer} (${f.kind.material}, ${f.kind.cards} card(s) ${f.kind.sizeMin}-${f.kind.sizeMax} m tall within ${f.kind.clumpRadius} m${f.triangles ? `, ${f.triangles} triangles, culled under ${clumpDetailPx(f.kind)} px` : ''})${f.count ? '' : ': none, its layer is not here'}.`);
  }
  vegLap('ground cover and item data done');
  // Winter Wonderland (winterWonderland.js): strings of lights wound round some of the trees near a road, and along
  // the bridges' parapets; the eaves' are in the building tiles (beamngBuildings.js).
  let winterLightDaes = [];
  if (isWinter(exportTerrainData)) {
    const strips = [];
    const nearRoad = buildClearanceIndex(groundCarriageways.map((cw) => ({ points: cw.nodes, half: cw.half })));
    let lit = 0; let near = 0; let tall = 0; let capped = false; const firstLit = [];
    for (const [type, list] of forestPlacements) {
      const h0 = treeItemHeight(type); const c0 = treeItemCrown(type);
      if (!(h0 >= 4) || !(c0 > 0)) continue;   // (bushes, rocks, props)
      for (const it of list) {
        const h = h0 * (it.scale || 1);
        if (h > TREE_LIGHT_MAX_H_M) { tall++; continue; }
        if (!nearRoad(it.pos[0], it.pos[1], TREE_LIGHT_ROAD_M)) continue;
        near++;
        const seed = `${type}:${it.pos[0]}:${it.pos[1]}`;
        if (winterHash(seed, 'lit') >= TREE_LIGHT_SHARE) continue;
        if (lit >= TREE_LIGHT_CAP) { capped = true; continue; }
        strips.push(...treeLightStrips(it.pos, h, c0 * (it.scale || 1), seed, type));
        if (lit < 6) firstLit.push(`${type.replace(/^mapng_tree_/, '')} ${h.toFixed(1)} m at ${it.pos.map((v) => v.toFixed(1)).join(', ')}`);
        lit++;
      }
    }
    const treeStrips = strips.length;
    const tops = ex.bridgeDaes?.parapetTops || [];
    const along = new Map();   // deck -> metres of string so far (the pattern carried on along the parapet)
    for (const { deck, seg } of tops) {
      const u0 = along.get(deck) || 0;
      const s = parapetLightStrips(seg[0], seg[1], `deck:${deck}`, u0);
      if (s.length < 0.05) continue;
      along.set(deck, u0 + s.length); strips.push(s);
    }
    winterLightDaes = generateWinterLightDAEs(strips);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Winter Wonderland, lights: ${lit} tree(s) with a string wound round them (of ${near} within ${TREE_LIGHT_ROAD_M} m of a road, about ${Math.round(TREE_LIGHT_SHARE * 100)}% drawn; ${tall} over ${TREE_LIGHT_MAX_H_M} m left dark${capped ? `; stopped at the cap of ${TREE_LIGHT_CAP}` : ''}), ${treeStrips} strip(s); ${strips.length - treeStrips} strip(s) along ${along.size} bridge deck(s)' parapets (${Math.round([...along.values()].reduce((a, b) => a + b, 0))} m); ${winterLightDaes.length} model tile(s).${firstLit.length ? ` The first lit trees: ${firstLit.join('; ')}.` : ''}`);
    vegLap('winter lights built');
  }
  // (and the Christmas props: decorated trees on squares and in parks, presents, candy canes, snowmen, a Santa)
  let winterDecor = [];
  if (isWinter(exportTerrainData)) {
    const nearRoadEdge = buildClearanceIndex(groundCarriageways.map((cw) => ({ points: cw.nodes, half: cw.half })));
    const plan = planWinterDecor({
      features: exportTerrainData.osmFeatures || [], half: (exportTerrainData.width * squareSize) / 2,
      toWorld: (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0),
      groundAt: terrainGroundAt(exportTerrainData, squareSize), nearRoad: nearRoadEdge,
      avoid: [...(ex.streetFurnitureObjects || []), ...(ex.signObjects || []), ...(ex.trafficSignalObjects || [])].filter((o) => Array.isArray(o?.position)).map((o) => [o.position[0], o.position[1]]),
    });
    winterDecor = plan.items;
    const st = plan.stats;
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Winter Wonderland, props: ${st.trees} decorated tree(s) (squares, market places, pedestrian areas and parks; ${st.areas} area(s) looked at, ${st.noRoom} with no free spot clear of buildings, water and roads, ${st.capped} past the cap), ${st.presents} present(s), ${st.canes} candy cane(s), ${st.snowmen} snowman/snowmen in parks, gardens, playgrounds and school grounds, ${st.santa} Santa.`);
  }
  ex.winterDecor = winterDecor;
  Object.assign(ex, { treeMix, forestPlacements, forestFiles, groundCoverObjects, managedForestItemData, grassClumps, winterLightDaes });
}

export async function exportBundledAssets(ex) {
  const { beginStep, yield_, exportTerrainData, squareSize } = ex;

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
  Object.assign(ex, { mapngFlagFiles, mapngFlagPosition, cubemapFiles, useUniversalCubemap });
}
